#!/usr/bin/env python3
"""
AI 不安全行为检测系统 - 后端服务 (v3)
- 移除OpenCV依赖，浏览器端提取帧
- 兼容PythonAnywhere WSGI部署
- 视频不上传服务器，仅传输帧图片
"""
import os
import json
import re
import uuid
import time
import requests
from flask import Flask, render_template, request, jsonify

app = Flask(__name__)
app.config['MAX_CONTENT_LENGTH'] = 100 * 1024 * 1024  # 100MB (帧数据)

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
RESULTS_FOLDER = os.path.join(BASE_DIR, 'results')
os.makedirs(RESULTS_FOLDER, exist_ok=True)

CONFIG_FILE = os.path.join(BASE_DIR, 'config.json')

DEFAULT_PROMPT = """你是一个专业的安全行为分析专家。请仔细分析以下从视频中提取的帧，识别其中存在的不安全行为。

不安全行为包括但不限于：
- 未佩戴个人防护装备（安全帽、安全带、防护眼镜、防护手套、防护鞋等）
- 违规操作设备或机械
- 危险攀爬或高处作业未采取防护措施
- 在禁止区域吸烟或使用明火
- 违规搬运、堆放或存储物品
- 操作设备时使用手机或注意力分散
- 未经授权进入危险或受限区域
- 作业现场违章指挥或违章作业
- 其他违反安全规程的行为

请严格按照以下JSON格式返回分析结果（不要包含任何其他文字或解释）：
{
  "unsafe_behaviors": [
    {
      "type": "行为类型（如：未佩戴安全帽）",
      "description": "详细描述该不安全行为的具体情况",
      "severity": "高/中/低",
      "suggested_timestamp": "大概出现的时间点（秒），如：5.0"
    }
  ]
}

如果未发现任何不安全行为，请返回：
{"unsafe_behaviors": []}"""


def load_config():
    if os.path.exists(CONFIG_FILE):
        with open(CONFIG_FILE, 'r', encoding='utf-8') as f:
            return json.load(f)
    return {
        'api_url': '',
        'api_key': '',
        'model_name': '',
        'frame_interval': 2,
        'max_frames': 1000,
        'batch_size': 10,
        'custom_prompt': ''
    }


def save_config(config):
    with open(CONFIG_FILE, 'w', encoding='utf-8') as f:
        json.dump(config, f, indent=2, ensure_ascii=False)


def analyze_frames_with_ai(config, frames):
    """将一批帧发送到AI API进行分析（兼容OpenAI格式）"""
    api_url = config.get('api_url', '').strip()
    api_key = config.get('api_key', '').strip()
    model_name = config.get('model_name', '').strip()
    prompt = config.get('custom_prompt', '').strip() or DEFAULT_PROMPT

    if not api_url:
        return {'error': '请先在API配置中填写API地址'}
    if not api_key:
        return {'error': '请先在API配置中填写API密钥'}
    if not model_name:
        return {'error': '请先在API配置中填写模型名称'}

    timestamp_info = "\n".join([f"第{i+1}帧: {f['timestamp']}秒" for i, f in enumerate(frames)])
    full_prompt = prompt + "\n\n帧时间信息:\n" + timestamp_info

    content = [{'type': 'text', 'text': full_prompt}]

    for frame in frames:
        content.append({
            'type': 'image_url',
            'image_url': {
                'url': f"data:image/jpeg;base64,{frame['base64']}"
            }
        })

    headers = {
        'Authorization': f'Bearer {api_key}',
        'Content-Type': 'application/json'
    }

    payload = {
        'model': model_name,
        'messages': [{'role': 'user', 'content': content}],
        'max_tokens': 4096,
        'temperature': 0.1
    }

    try:
        response = requests.post(api_url, headers=headers, json=payload, timeout=180)

        if response.status_code != 200:
            error_detail = response.text[:500] if response.text else '无详细信息'
            return {'error': f'API返回错误码 {response.status_code}: {error_detail}'}

        result = response.json()

        text = None
        try:
            text = result['choices'][0]['message']['content']
        except (KeyError, IndexError, TypeError):
            pass

        if text is None:
            for key in ['content', 'output', 'response', 'result']:
                if key in result and isinstance(result[key], str):
                    text = result[key]
                    break
            if text is None:
                raw = json.dumps(result, ensure_ascii=False)[:1000]
                return {'error': f'无法解析API响应格式，返回内容: {raw}'}

        return parse_ai_response(text)

    except requests.exceptions.Timeout:
        return {'error': 'API请求超时（180秒）'}
    except requests.exceptions.ConnectionError:
        return {'error': '无法连接API服务器，请检查API地址是否正确'}
    except requests.exceptions.JSONDecodeError:
        return {'error': 'API返回的内容不是有效的JSON格式'}
    except Exception as e:
        return {'error': f'API请求异常: {str(e)}'}


def parse_ai_response(text):
    """解析AI返回的文本，提取不安全行为列表"""
    if not text:
        return {'error': 'AI返回了空内容'}

    try:
        data = json.loads(text.strip())
        if 'unsafe_behaviors' in data:
            return {'success': True, 'behaviors': data['unsafe_behaviors'], 'raw': text}
    except (json.JSONDecodeError, TypeError):
        pass

    code_match = re.search(r'```(?:json)?\s*([\s\S]*?)```', text)
    if code_match:
        try:
            data = json.loads(code_match.group(1).strip())
            if 'unsafe_behaviors' in data:
                return {'success': True, 'behaviors': data['unsafe_behaviors'], 'raw': text}
        except (json.JSONDecodeError, TypeError):
            pass

    json_match = re.search(r'\{[\s\S]*"unsafe_behaviors"[\s\S]*\}', text)
    if json_match:
        try:
            data = json.loads(json_match.group(0))
            if 'unsafe_behaviors' in data:
                return {'success': True, 'behaviors': data['unsafe_behaviors'], 'raw': text}
        except (json.JSONDecodeError, TypeError):
            pass

    return {'success': True, 'behaviors': [], 'raw': text, 'unparsed': True}


def merge_behaviors(all_behaviors):
    """合并多批次的行为结果，去除重复"""
    merged = []
    seen = set()
    for b in all_behaviors:
        btype = b.get('type', '').strip()
        bdesc = b.get('description', '').strip()[:80]
        key = (btype, bdesc)
        if key not in seen:
            seen.add(key)
            merged.append(b)
    return merged


def save_result_to_disk(task_id, result_data):
    """保存分析结果到磁盘"""
    result_file = os.path.join(RESULTS_FOLDER, f"{task_id}.json")
    with open(result_file, 'w', encoding='utf-8') as f:
        json.dump(result_data, f, indent=2, ensure_ascii=False)


# ==================== 路由 ====================

@app.route('/')
def index():
    return render_template('index.html')


@app.route('/api/config', methods=['GET', 'POST'])
def config_route():
    if request.method == 'POST':
        data = request.json
        save_config(data)
        return jsonify({'success': True, 'message': '配置已保存'})
    else:
        return jsonify(load_config())


@app.route('/api/analyze-frames', methods=['POST'])
def analyze_frames():
    """接收浏览器端提取的帧，发送给AI分析"""
    data = request.json
    frames = data.get('frames', [])
    batch_index = data.get('batch_index', 0)
    total_batches = data.get('total_batches', 1)
    filename = data.get('filename', 'unknown')

    if not frames:
        return jsonify({'error': '没有收到帧数据'}), 400

    config = load_config()

    if not config.get('api_url') or not config.get('api_key') or not config.get('model_name'):
        return jsonify({'error': '请先配置API地址、密钥和模型名称'}), 400

    result = analyze_frames_with_ai(config, frames)

    return jsonify({
        'batch_index': batch_index,
        'total_batches': total_batches,
        'frame_count': len(frames),
        'result': result,
        'timestamp_range': {
            'start': frames[0]['timestamp'] if frames else 0,
            'end': frames[-1]['timestamp'] if frames else 0
        }
    })


@app.route('/api/save-result', methods=['POST'])
def save_result():
    """保存完整分析结果"""
    data = request.json
    task_id = str(uuid.uuid4())[:8]

    all_behaviors = data.get('behaviors', [])
    merged = merge_behaviors(all_behaviors)

    result_data = {
        'task_id': task_id,
        'filename': data.get('filename', ''),
        'timestamp': time.strftime('%Y-%m-%d %H:%M:%S'),
        'duration': data.get('duration', 0),
        'frame_count': data.get('frame_count', 0),
        'batch_count': data.get('batch_count', 0),
        'result': {
            'success': True,
            'behaviors': merged,
            'batch_errors': data.get('batch_errors')
        }
    }

    save_result_to_disk(task_id, result_data)

    return jsonify({'success': True, 'task_id': task_id, 'behavior_count': len(merged)})


@app.route('/api/test', methods=['POST'])
def test_api():
    """测试API连接"""
    config = request.json
    api_url = config.get('api_url', '').strip()
    api_key = config.get('api_key', '').strip()
    model_name = config.get('model_name', '').strip()

    if not api_url or not api_key or not model_name:
        return jsonify({'error': '请填写完整的API地址、密钥和模型名称'})

    headers = {
        'Authorization': f'Bearer {api_key}',
        'Content-Type': 'application/json'
    }

    payload = {
        'model': model_name,
        'messages': [{'role': 'user', 'content': '请回复"连接成功"四个字。'}],
        'max_tokens': 50
    }

    try:
        response = requests.post(api_url, headers=headers, json=payload, timeout=30)
        if response.status_code == 200:
            return jsonify({'success': True, 'message': 'API连接测试成功'})
        else:
            detail = response.text[:300] if response.text else ''
            return jsonify({'error': f'API返回错误码 {response.status_code}: {detail}'})
    except requests.exceptions.Timeout:
        return jsonify({'error': 'API连接超时，请检查网络或API地址'})
    except requests.exceptions.ConnectionError:
        return jsonify({'error': '无法连接API服务器，请检查API地址是否正确'})
    except Exception as e:
        return jsonify({'error': f'测试失败: {str(e)}'})


@app.route('/api/history')
def history():
    """获取历史分析结果列表"""
    results = []
    if not os.path.exists(RESULTS_FOLDER):
        return jsonify({'results': results})
    for f in sorted(os.listdir(RESULTS_FOLDER), reverse=True):
        if f.endswith('.json'):
            filepath = os.path.join(RESULTS_FOLDER, f)
            try:
                with open(filepath, 'r', encoding='utf-8') as fh:
                    data = json.load(fh)
                    behaviors = data.get('result', {}).get('behaviors', [])
                    results.append({
                        'task_id': data.get('task_id', ''),
                        'filename': data.get('filename', ''),
                        'timestamp': data.get('timestamp', ''),
                        'duration': data.get('duration', 0),
                        'frame_count': data.get('frame_count', 0),
                        'batch_count': data.get('batch_count', 0),
                        'behavior_count': len(behaviors)
                    })
            except Exception:
                pass
    return jsonify({'results': results})


@app.route('/api/history/<task_id>')
def history_detail(task_id):
    """获取指定历史分析结果详情"""
    filepath = os.path.join(RESULTS_FOLDER, f"{task_id}.json")
    if not os.path.exists(filepath):
        return jsonify({'error': '结果不存在'}), 404
    with open(filepath, 'r', encoding='utf-8') as f:
        return jsonify(json.load(f))


@app.route('/api/history/<task_id>', methods=['DELETE'])
def delete_history(task_id):
    """删除指定历史结果"""
    filepath = os.path.join(RESULTS_FOLDER, f"{task_id}.json")
    if os.path.exists(filepath):
        os.remove(filepath)
        return jsonify({'success': True})
    return jsonify({'error': '结果不存在'}), 404


# WSGI 入口（PythonAnywhere等平台使用）
application = app

if __name__ == '__main__':
    port = int(os.environ.get('PORT', 5000))
    app.run(host='0.0.0.0', port=port, threaded=True)

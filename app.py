#!/usr/bin/env python3
"""
AI 不安全行为检测系统 - 后端服务
支持长视频分批分析、结果持久化、移动端适配
"""
import os
import json
import base64
import re
import uuid
import time
import threading
from flask import Flask, render_template, request, jsonify, send_from_directory
import cv2
import requests

app = Flask(__name__)
app.config['MAX_CONTENT_LENGTH'] = 500 * 1024 * 1024  # 500MB

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
UPLOAD_FOLDER = os.path.join(BASE_DIR, 'uploads')
RESULTS_FOLDER = os.path.join(BASE_DIR, 'results')
os.makedirs(UPLOAD_FOLDER, exist_ok=True)
os.makedirs(RESULTS_FOLDER, exist_ok=True)

CONFIG_FILE = os.path.join(BASE_DIR, 'config.json')

# 异步分析状态存储
analysis_state = {}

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

ALLOWED_EXTENSIONS = {'.mp4', '.avi', '.mov', '.mkv', '.wmv', '.flv', '.webm', '.m4v'}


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


def extract_frames(video_path, interval=2, max_frames=1000, max_width=1280):
    """从视频中按间隔提取帧（使用seek优化，支持长视频）"""
    frames = []
    cap = cv2.VideoCapture(video_path)

    if not cap.isOpened():
        return [], 0, "无法打开视频文件，请检查文件格式是否正确"

    fps = cap.get(cv2.CAP_PROP_FPS)
    total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    duration = total_frames / fps if fps > 0 else 0

    if fps <= 0 or total_frames <= 0:
        cap.release()
        return [], 0, "无法读取视频信息，文件可能已损坏"

    frame_step = max(1, int(fps * interval))
    # 计算需要提取的帧索引，使用seek跳转避免逐帧遍历
    target_indices = list(range(0, total_frames, frame_step))[:max_frames]

    for idx in target_indices:
        cap.set(cv2.CAP_PROP_POS_FRAMES, idx)
        ret, frame = cap.read()
        if not ret:
            break

        h, w = frame.shape[:2]
        if w > max_width:
            scale = max_width / w
            frame = cv2.resize(frame, (max_width, int(h * scale)))

        _, buffer = cv2.imencode('.jpg', frame, [cv2.IMWRITE_JPEG_QUALITY, 85])
        img_base64 = base64.b64encode(buffer).decode('utf-8')
        timestamp = idx / fps if fps > 0 else 0

        frames.append({
            'base64': img_base64,
            'timestamp': round(timestamp, 2)
        })

    cap.release()
    return frames, round(duration, 2), None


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

    # 构建请求内容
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

        # 尝试从响应中提取文本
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

    # 策略1: 直接解析JSON
    try:
        data = json.loads(text.strip())
        if 'unsafe_behaviors' in data:
            return {'success': True, 'behaviors': data['unsafe_behaviors'], 'raw': text}
    except (json.JSONDecodeError, TypeError):
        pass

    # 策略2: 从代码块中提取JSON
    code_match = re.search(r'```(?:json)?\s*([\s\S]*?)```', text)
    if code_match:
        try:
            data = json.loads(code_match.group(1).strip())
            if 'unsafe_behaviors' in data:
                return {'success': True, 'behaviors': data['unsafe_behaviors'], 'raw': text}
        except (json.JSONDecodeError, TypeError):
            pass

    # 策略3: 在文本中搜索包含unsafe_behaviors的JSON对象
    json_match = re.search(r'\{[\s\S]*"unsafe_behaviors"[\s\S]*\}', text)
    if json_match:
        try:
            data = json.loads(json_match.group(0))
            if 'unsafe_behaviors' in data:
                return {'success': True, 'behaviors': data['unsafe_behaviors'], 'raw': text}
        except (json.JSONDecodeError, TypeError):
            pass

    # 策略4: 无法解析为JSON，返回原始文本供用户查看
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
    """保存分析结果到磁盘（持久化）"""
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


@app.route('/api/tunnel-status')
def tunnel_status():
    """返回当前隧道公网URL"""
    url_file = '/data/user/work/current_tunnel_url.txt'
    try:
        with open(url_file, 'r') as f:
            url = f.read().strip()
        return jsonify({'url': url, 'status': 'connected'})
    except:
        return jsonify({'url': '', 'status': 'disconnected'})


@app.route('/api/upload', methods=['POST'])
def upload():
    if 'video' not in request.files:
        return jsonify({'error': '请选择视频文件'}), 400

    file = request.files['video']
    if file.filename == '':
        return jsonify({'error': '请选择视频文件'}), 400

    ext = os.path.splitext(file.filename)[1].lower()
    if ext not in ALLOWED_EXTENSIONS:
        return jsonify({'error': f'不支持的视频格式: {ext}，支持: {", ".join(sorted(ALLOWED_EXTENSIONS))}'}), 400

    file_id = str(uuid.uuid4())[:8]
    filename = f"{file_id}{ext}"
    filepath = os.path.join(UPLOAD_FOLDER, filename)
    file.save(filepath)

    # 获取视频信息
    cap = cv2.VideoCapture(filepath)
    fps = cap.get(cv2.CAP_PROP_FPS)
    total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    duration = total_frames / fps if fps > 0 else 0
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    cap.release()

    file_size = os.path.getsize(filepath)

    return jsonify({
        'success': True,
        'file_id': file_id,
        'filename': file.filename,
        'filepath': f"/uploads/{filename}",
        'size': file_size,
        'duration': round(duration, 2),
        'fps': round(fps, 2),
        'resolution': f"{width}x{height}" if width and height else '未知'
    })


@app.route('/api/estimate', methods=['POST'])
def estimate():
    """预估分析参数（帧数、批次数、预计时间）"""
    data = request.json
    file_id = data.get('file_id')

    if not file_id:
        return jsonify({'error': '缺少文件ID'}), 400

    video_path = None
    for ext in ALLOWED_EXTENSIONS:
        path = os.path.join(UPLOAD_FOLDER, f"{file_id}{ext}")
        if os.path.exists(path):
            video_path = path
            break

    if not video_path:
        return jsonify({'error': '视频文件未找到'}), 404

    config = load_config()
    interval = config.get('frame_interval', 2)
    batch_size = config.get('batch_size', 10)
    max_frames = config.get('max_frames', 1000)

    cap = cv2.VideoCapture(video_path)
    fps = cap.get(cv2.CAP_PROP_FPS)
    total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    duration = total_frames / fps if fps > 0 else 0
    cap.release()

    estimated_frames = min(int(duration / interval), max_frames)
    estimated_batches = (estimated_frames + batch_size - 1) // batch_size
    # 预估每批约15秒
    estimated_time_min = round(estimated_batches * 0.25, 1)

    return jsonify({
        'duration': round(duration, 2),
        'interval': interval,
        'batch_size': batch_size,
        'max_frames': max_frames,
        'estimated_frames': estimated_frames,
        'estimated_batches': estimated_batches,
        'estimated_time_min': estimated_time_min,
        'is_long_video': duration > 300  # 超过5分钟
    })


@app.route('/api/analyze', methods=['POST'])
def analyze():
    data = request.json
    file_id = data.get('file_id')

    if not file_id:
        return jsonify({'error': '缺少文件ID'}), 400

    # 查找视频文件
    video_path = None
    for ext in ALLOWED_EXTENSIONS:
        path = os.path.join(UPLOAD_FOLDER, f"{file_id}{ext}")
        if os.path.exists(path):
            video_path = path
            break

    if not video_path:
        return jsonify({'error': '视频文件未找到，请重新上传'}), 404

    config = load_config()

    if not config.get('api_url') or not config.get('api_key') or not config.get('model_name'):
        return jsonify({'error': '请先配置API地址、密钥和模型名称'}), 400

    task_id = str(uuid.uuid4())[:8]

    analysis_state[task_id] = {
        'status': 'processing',
        'progress': 5,
        'message': '正在初始化分析任务...'
    }

    def run_analysis():
        try:
            # 步骤1：提取所有帧
            analysis_state[task_id]['message'] = '正在提取视频帧（长视频可能需要1-2分钟）...'
            analysis_state[task_id]['progress'] = 10

            interval = config.get('frame_interval', 2)
            max_frames = config.get('max_frames', 1000)
            batch_size = config.get('batch_size', 10)

            frames, duration, error = extract_frames(video_path, interval, max_frames)

            if error:
                analysis_state[task_id] = {
                    'status': 'error',
                    'error': error
                }
                return

            if not frames:
                analysis_state[task_id] = {
                    'status': 'error',
                    'error': '未能从视频中提取到任何帧'
                }
                return

            total_batches = (len(frames) + batch_size - 1) // batch_size

            analysis_state[task_id]['message'] = (
                f'已提取 {len(frames)} 帧，分为 {total_batches} 批，开始AI分析...'
            )
            analysis_state[task_id]['progress'] = 15

            all_behaviors = []
            batch_errors = []

            # 步骤2：分批发送到AI分析
            for i in range(total_batches):
                start_idx = i * batch_size
                end_idx = min((i + 1) * batch_size, len(frames))
                batch_frames = frames[start_idx:end_idx]

                ts_start = batch_frames[0]['timestamp']
                ts_end = batch_frames[-1]['timestamp']
                analysis_state[task_id]['message'] = (
                    f'正在分析第 {i+1}/{total_batches} 批 '
                    f'（{ts_start}秒 - {ts_end}秒）...'
                )
                analysis_state[task_id]['progress'] = int(15 + (i / max(total_batches, 1)) * 80)
                analysis_state[task_id]['current_batch'] = i + 1
                analysis_state[task_id]['total_batches'] = total_batches

                result = analyze_frames_with_ai(config, batch_frames)

                if 'error' in result:
                    batch_errors.append(f'批次 {i+1}（{ts_start}s-{ts_end}s）: {result["error"]}')
                else:
                    if result.get('behaviors'):
                        all_behaviors.extend(result['behaviors'])

            # 步骤3：合并去重
            merged = merge_behaviors(all_behaviors)

            result_data = {
                'success': True,
                'behaviors': merged,
                'batch_errors': batch_errors if batch_errors else None
            }

            # 保存到磁盘（持久化，服务重启后不丢失）
            full_result = {
                'task_id': task_id,
                'filename': data.get('filename', os.path.basename(video_path)),
                'timestamp': time.strftime('%Y-%m-%d %H:%M:%S'),
                'duration': duration,
                'frame_count': len(frames),
                'batch_count': total_batches,
                'result': result_data
            }
            save_result_to_disk(task_id, full_result)

            analysis_state[task_id] = {
                'status': 'completed',
                'progress': 100,
                'message': '分析完成',
                'result': result_data,
                'frame_count': len(frames),
                'duration': duration,
                'batch_count': total_batches
            }

        except Exception as e:
            analysis_state[task_id] = {
                'status': 'error',
                'error': f'分析过程中出现异常: {str(e)}'
            }

    thread = threading.Thread(target=run_analysis, daemon=True)
    thread.start()

    return jsonify({'task_id': task_id})


@app.route('/api/status/<task_id>')
def status(task_id):
    if task_id not in analysis_state:
        return jsonify({'error': '任务不存在或已过期'}), 404
    return jsonify(analysis_state[task_id])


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


@app.route('/uploads/<filename>')
def uploaded_file(filename):
    return send_from_directory(UPLOAD_FOLDER, filename)


@app.route('/api/clear', methods=['POST'])
def clear_uploads():
    """清理上传的视频文件"""
    try:
        for f in os.listdir(UPLOAD_FOLDER):
            filepath = os.path.join(UPLOAD_FOLDER, f)
            if os.path.isfile(filepath):
                os.remove(filepath)
        return jsonify({'success': True, 'message': '已清理上传文件'})
    except Exception as e:
        return jsonify({'error': str(e)})


if __name__ == '__main__':
    debug_mode = os.environ.get('FLASK_DEBUG', '0') == '1'
    port = int(os.environ.get('PORT', 5000))
    app.run(host='0.0.0.0', port=port, debug=debug_mode, use_reloader=debug_mode, threaded=True)

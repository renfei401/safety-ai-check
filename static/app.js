// ============================================================
// AI 不安全行为检测系统 - 前端逻辑 (v3)
// 浏览器端帧提取 + 分批发送给AI分析
// 无需服务器端OpenCV，兼容PythonAnywhere
// ============================================================

// 全局状态
let selectedFile = null;
let videoInfo = { duration: 0, width: 0, height: 0 };
let config = {};

// DOM元素
const $ = (id) => document.getElementById(id);

// ==================== 初始化 ====================
document.addEventListener('DOMContentLoaded', () => {
    loadConfig();
    initEvents();
});

function initEvents() {
    // 文件选择
    $('selectFileBtn').addEventListener('click', () => $('fileInput').click());
    $('fileInput').addEventListener('change', (e) => {
        if (e.target.files[0]) handleFileSelect(e.target.files[0]);
    });

    // 拖拽
    const zone = $('uploadZone');
    zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('drag-over'); });
    zone.addEventListener('dragleave', () => zone.classList.remove('drag-over'));
    zone.addEventListener('drop', (e) => {
        e.preventDefault();
        zone.classList.remove('drag-over');
        if (e.dataTransfer.files[0]) handleFileSelect(e.dataTransfer.files[0]);
    });

    // 分析按钮
    $('analyzeBtn').addEventListener('click', startAnalysis);
    $('reuploadBtn').addEventListener('click', resetUpload);

    // 配置弹窗
    $('openConfigBtn').addEventListener('click', openConfig);
    $('closeConfigBtn').addEventListener('click', closeConfig);
    $('cancelConfigBtn').addEventListener('click', closeConfig);
    $('saveConfigBtn').addEventListener('click', saveConfig);
    $('testApiBtn').addEventListener('click', testApi);

    // 历史
    $('historyBtn').addEventListener('click', openHistory);
    $('closeHistoryBtn').addEventListener('click', closeHistory);
}

// ==================== Toast 通知 ====================
function toast(msg, type = 'info') {
    const container = $('toastContainer');
    const el = document.createElement('div');
    el.className = `toast toast-${type}`;
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(() => { el.classList.add('toast-show'); }, 10);
    setTimeout(() => {
        el.classList.remove('toast-show');
        setTimeout(() => el.remove(), 300);
    }, 4000);
}

// ==================== 配置管理 ====================
async function loadConfig() {
    try {
        const resp = await fetch('/api/config');
        config = await resp.json();
        if (config.api_url) $('apiUrl').value = config.api_url;
        if (config.api_key) $('apiKey').value = config.api_key;
        if (config.model_name) $('modelName').value = config.model_name;
        if (config.frame_interval) $('frameInterval').value = config.frame_interval;
        if (config.batch_size) $('batchSize').value = config.batch_size;
        if (config.max_frames) $('maxFrames').value = config.max_frames;
        if (config.custom_prompt) $('customPrompt').value = config.custom_prompt;
    } catch (e) {
        console.error('加载配置失败:', e);
    }
}

function openConfig() {
    $('configModal').style.display = 'flex';
}
function closeConfig() {
    $('configModal').style.display = 'none';
}

async function saveConfig() {
    const data = {
        api_url: $('apiUrl').value.trim(),
        api_key: $('apiKey').value.trim(),
        model_name: $('modelName').value.trim(),
        frame_interval: parseFloat($('frameInterval').value) || 2,
        batch_size: parseInt($('batchSize').value) || 10,
        max_frames: parseInt($('maxFrames').value) || 1000,
        custom_prompt: $('customPrompt').value.trim()
    };
    try {
        const resp = await fetch('/api/config', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data)
        });
        const result = await resp.json();
        if (result.success) {
            config = data;
            toast('配置已保存', 'success');
            closeConfig();
        } else {
            toast(result.error || '保存失败', 'error');
        }
    } catch (e) {
        toast('保存失败: ' + e.message, 'error');
    }
}

async function testApi() {
    const data = {
        api_url: $('apiUrl').value.trim(),
        api_key: $('apiKey').value.trim(),
        model_name: $('modelName').value.trim()
    };
    if (!data.api_url || !data.api_key || !data.model_name) {
        toast('请先填写完整的API信息', 'error');
        return;
    }
    $('testApiBtn').textContent = '测试中...';
    $('testApiBtn').disabled = true;
    try {
        const resp = await fetch('/api/test', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data)
        });
        const result = await resp.json();
        if (result.success) {
            toast('API连接测试成功', 'success');
        } else {
            toast(result.error || '测试失败', 'error');
        }
    } catch (e) {
        toast('测试失败: ' + e.message, 'error');
    }
    $('testApiBtn').textContent = '测试连接';
    $('testApiBtn').disabled = false;
}

// ==================== 文件选择（本地，不上传） ====================
function handleFileSelect(file) {
    if (!file.type.startsWith('video/')) {
        toast('请选择视频文件', 'error');
        return;
    }

    selectedFile = file;

    // 用本地URL加载视频
    const video = $('extractVideo');
    video.src = URL.createObjectURL(file);

    video.addEventListener('loadedmetadata', () => {
        videoInfo = {
            duration: video.duration,
            width: video.videoWidth,
            height: video.videoHeight
        };
        showVideoInfo(file);
    }, { once: true });

    video.load();
}

function showVideoInfo(file) {
    $('uploadSection').style.display = 'none';
    $('previewSection').style.display = 'block';

    // 预览
    $('videoPreview').src = URL.createObjectURL(file);

    // 文件信息
    $('fileName').textContent = file.name;
    $('fileSize').textContent = formatSize(file.size);
    $('fileDuration').textContent = formatDuration(videoInfo.duration);
    $('fileResolution').textContent = `${videoInfo.width}x${videoInfo.height}`;
    $('fileFps').textContent = '自动';

    // 预估
    showEstimate();
}

function showEstimate() {
    const interval = parseFloat($('frameInterval').value) || 2;
    const batchSize = parseInt($('batchSize').value) || 10;
    const maxFrames = parseInt($('maxFrames').value) || 1000;

    const estFrames = Math.min(Math.floor(videoInfo.duration / interval), maxFrames);
    const estBatches = Math.ceil(estFrames / batchSize);
    const estTime = (estBatches * 0.25).toFixed(1);

    $('estFrames').textContent = estFrames;
    $('estBatches').textContent = estBatches;
    $('estTime').textContent = estTime + '分钟';

    if (videoInfo.duration > 300) {
        $('estimateHint').textContent = '长视频：帧提取在浏览器中进行，分批发送给AI分析，请耐心等待';
    } else {
        $('estimateHint').textContent = '视频帧在浏览器中提取，仅帧图片发送到服务器分析';
    }

    $('estimateBox').style.display = 'block';
}

function resetUpload() {
    selectedFile = null;
    $('fileInput').value = '';
    $('previewSection').style.display = 'none';
    $('resultSection').style.display = 'none';
    $('progressSection').style.display = 'none';
    $('uploadSection').style.display = 'block';
}

// ==================== 核心：浏览器端帧提取 + 分析 ====================
async function startAnalysis() {
    if (!selectedFile) {
        toast('请先选择视频文件', 'error');
        return;
    }

    // 读取最新配置
    const interval = parseFloat($('frameInterval').value) || 2;
    const batchSize = parseInt($('batchSize').value) || 10;
    const maxFrames = parseInt($('maxFrames').value) || 1000;

    if (!config.api_url && !$('apiUrl').value) {
        toast('请先配置API信息', 'error');
        openConfig();
        return;
    }

    // 如果配置弹窗中有值，先保存
    if ($('apiUrl').value && (!config.api_url || config.api_url !== $('apiUrl').value)) {
        await saveConfig();
    }

    // 切换到进度界面
    $('previewSection').style.display = 'none';
    $('progressSection').style.display = 'block';
    $('resultSection').style.display = 'none';
    $('progressBar').style.width = '0%';
    $('progressPercent').textContent = '0%';

    const video = $('extractVideo');
    const canvas = $('extractCanvas');
    const ctx = canvas.getContext('2d');

    // 计算帧时间点
    const totalDuration = videoInfo.duration;
    const timestamps = [];
    for (let t = 0; t < totalDuration; t += interval) {
        timestamps.push(t);
        if (timestamps.length >= maxFrames) break;
    }

    const totalBatches = Math.ceil(timestamps.length / batchSize);
    const allBehaviors = [];
    const batchErrors = [];

    $('progressMessage').textContent = `正在提取视频帧（共${timestamps.length}帧）...`;
    $('progressBatch').textContent = '';

    // 提取帧 + 分批发送
    for (let batchIdx = 0; batchIdx < totalBatches; batchIdx++) {
        const start = batchIdx * batchSize;
        const end = Math.min(start + batchSize, timestamps.length);
        const batchTimestamps = timestamps.slice(start, end);

        // 进度：帧提取阶段
        $('progressMessage').textContent = `正在提取第 ${batchIdx + 1}/${totalBatches} 批的帧...`;
        $('progressBar').style.width = `${Math.round((batchIdx / totalBatches) * 100)}%`;
        $('progressPercent').textContent = `${Math.round((batchIdx / totalBatches) * 100)}%`;

        // 提取这一批的帧
        const frames = [];
        for (const ts of batchTimestamps) {
            try {
                const base64 = await extractFrame(video, canvas, ctx, ts);
                frames.push({ base64, timestamp: Math.round(ts * 100) / 100 });
            } catch (e) {
                console.warn(`帧提取失败 (t=${ts}s):`, e);
            }
        }

        if (frames.length === 0) {
            batchErrors.push(`批次 ${batchIdx + 1}: 帧提取失败`);
            continue;
        }

        // 发送给服务器分析
        $('progressMessage').textContent = `正在分析第 ${batchIdx + 1}/${totalBatches} 批（${frames[0].timestamp}秒 - ${frames[frames.length - 1].timestamp}秒）...`;
        $('progressBatch').textContent = `帧 ${frames.length} | 时间 ${frames[0].timestamp}s-${frames[frames.length - 1].timestamp}s`;

        try {
            const resp = await fetch('/api/analyze-frames', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    frames: frames,
                    batch_index: batchIdx,
                    total_batches: totalBatches,
                    filename: selectedFile.name
                })
            });

            const data = await resp.json();

            if (data.result && data.result.error) {
                batchErrors.push(`批次 ${batchIdx + 1}（${frames[0].timestamp}s-${frames[frames.length - 1].timestamp}s）: ${data.result.error}`);
            } else if (data.result && data.result.behaviors) {
                allBehaviors.push(...data.result.behaviors);
            }
        } catch (e) {
            batchErrors.push(`批次 ${batchIdx + 1}: 网络错误 - ${e.message}`);
        }

        // 更新进度
        const progress = Math.round(((batchIdx + 1) / totalBatches) * 100);
        $('progressBar').style.width = `${progress}%`;
        $('progressPercent').textContent = `${progress}%`;
    }

    // 保存结果到服务器
    $('progressMessage').textContent = '正在保存分析结果...';
    try {
        await fetch('/api/save-result', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                behaviors: allBehaviors,
                batch_errors: batchErrors.length ? batchErrors : null,
                filename: selectedFile.name,
                duration: videoInfo.duration,
                frame_count: timestamps.length,
                batch_count: totalBatches
            })
        });
    } catch (e) {
        console.warn('保存结果失败:', e);
    }

    // 显示结果
    showResults(allBehaviors, batchErrors, timestamps.length);
}

// 提取单帧：seek到指定时间，绘制到canvas，返回base64
function extractFrame(video, canvas, ctx, timestamp) {
    return new Promise((resolve, reject) => {
        // 设置canvas尺寸
        const maxW = 1280;
        let w = videoInfo.width;
        let h = videoInfo.height;
        if (w > maxW) {
            h = Math.round(h * (maxW / w));
            w = maxW;
        }
        canvas.width = w;
        canvas.height = h;

        // seek到指定时间
        const onSeeked = () => {
            try {
                ctx.drawImage(video, 0, 0, w, h);
                const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
                const base64 = dataUrl.split(',')[1];
                resolve(base64);
            } catch (e) {
                reject(e);
            }
        };

        video.addEventListener('seeked', onSeeked, { once: true });
        video.currentTime = timestamp;

        // 超时保护（5秒）
        setTimeout(() => {
            video.removeEventListener('seeked', onSeeked);
            reject(new Error('seek超时'));
        }, 5000);
    });
}

// ==================== 结果展示 ====================
function showResults(behaviors, errors, frameCount) {
    $('progressSection').style.display = 'none';
    $('resultSection').style.display = 'block';

    const section = $('resultSection');
    section.innerHTML = '';

    if (behaviors.length === 0 && errors.length === 0) {
        // 无不安全行为
        section.innerHTML = `
            <div class="result-card result-safe">
                <div class="result-safe-icon">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="48" height="48">
                        <path d="M9 12l2 2 4-4"/>
                        <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
                    </svg>
                </div>
                <h2 class="result-safe-title">未发现不安全行为</h2>
                <p class="result-safe-text">本次分析共检查了 ${frameCount} 帧，未识别到任何不安全行为。</p>
                <button class="btn btn-primary" onclick="location.reload()">分析新视频</button>
            </div>
        `;
        return;
    }

    if (behaviors.length > 0) {
        // 有不安全行为
        const cards = behaviors.map(b => {
            const sev = (b.severity || '中').trim();
            const sevClass = sev.includes('高') ? 'sev-high' : sev.includes('低') ? 'sev-low' : 'sev-mid';
            const ts = b.suggested_timestamp ? `${b.suggested_timestamp}秒` : '未标注';
            return `
                <div class="behavior-card">
                    <div class="behavior-header">
                        <span class="behavior-type">${b.type || '未知行为'}</span>
                        <span class="behavior-severity ${sevClass}">${sev}</span>
                    </div>
                    <p class="behavior-desc">${b.description || ''}</p>
                    <span class="behavior-time">出现时间: ${ts}</span>
                </div>
            `;
        }).join('');

        section.innerHTML = `
            <div class="result-header">
                <h2>发现 ${behaviors.length} 项不安全行为</h2>
                <p>共分析 ${frameCount} 帧</p>
            </div>
            <div class="behavior-list">${cards}</div>
            ${errors.length ? `<div class="batch-errors"><p>部分批次分析失败（${errors.length}批）:</p><ul>${errors.map(e => `<li>${e}</li>`).join('')}</ul></div>` : ''}
            <button class="btn btn-primary" onclick="location.reload()">分析新视频</button>
        `;
    } else if (errors.length > 0) {
        // 全部失败
        section.innerHTML = `
            <div class="result-card result-error">
                <h2>分析失败</h2>
                <p>所有批次均分析失败，请检查API配置。</p>
                <ul>${errors.map(e => `<li>${e}</li>`).join('')}</ul>
                <button class="btn btn-primary" onclick="location.reload()">重试</button>
            </div>
        `;
    }
}

// ==================== 历史记录 ====================
async function openHistory() {
    $('historyModal').style.display = 'flex';
    $('historyList').innerHTML = '<p class="history-empty">加载中...</p>';
    try {
        const resp = await fetch('/api/history');
        const data = await resp.json();
        if (data.results && data.results.length > 0) {
            $('historyList').innerHTML = data.results.map(r => `
                <div class="history-item" onclick="loadHistoryDetail('${r.task_id}')">
                    <div class="history-item-name">${r.filename}</div>
                    <div class="history-item-meta">
                        <span>${r.timestamp}</span>
                        <span>${r.duration}秒</span>
                        <span>${r.frame_count}帧</span>
                        <span class="history-item-count">${r.behavior_count}项问题</span>
                    </div>
                </div>
            `).join('');
        } else {
            $('historyList').innerHTML = '<p class="history-empty">暂无历史记录</p>';
        }
    } catch (e) {
        $('historyList').innerHTML = '<p class="history-empty">加载失败</p>';
    }
}

function closeHistory() {
    $('historyModal').style.display = 'none';
}

async function loadHistoryDetail(taskId) {
    try {
        const resp = await fetch(`/api/history/${taskId}`);
        const data = await resp.json();
        $('historyModal').style.display = 'none';
        $('uploadSection').style.display = 'none';
        $('previewSection').style.display = 'none';
        $('resultSection').style.display = 'block';

        const behaviors = data.result?.behaviors || [];
        const errors = data.result?.batch_errors || [];
        showResults(behaviors, errors, data.frame_count || 0);
    } catch (e) {
        toast('加载历史详情失败', 'error');
    }
}

// ==================== 工具函数 ====================
function formatSize(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB';
    if (bytes < 1073741824) return (bytes / 1048576).toFixed(1) + ' MB';
    return (bytes / 1073741824).toFixed(2) + ' GB';
}

function formatDuration(sec) {
    if (!sec || sec < 0) return '未知';
    const m = Math.floor(sec / 60);
    const s = Math.round(sec % 60);
    return `${m}分${s}秒`;
}

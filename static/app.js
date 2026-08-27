/**
 * AI 不安全行为检测系统 - 前端逻辑
 * 支持分批分析、预估、历史记录、移动端
 */

// ==================== 全局状态 ====================
const state = {
    fileId: null,
    filePath: null,
    fileName: null,
    taskPollingId: null
};

// ==================== 工具函数 ====================

function $(id) { return document.getElementById(id); }

function formatFileSize(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    if (bytes < 1024 * 1024 * 1024) return (bytes / 1024 / 1024).toFixed(1) + ' MB';
    return (bytes / 1024 / 1024 / 1024).toFixed(2) + ' GB';
}

function formatDuration(seconds) {
    const min = Math.floor(seconds / 60);
    const sec = Math.round(seconds % 60);
    if (min >= 60) {
        const hr = Math.floor(min / 60);
        const remMin = min % 60;
        return `${hr}时${remMin}分`;
    }
    return min > 0 ? `${min}分${sec}秒` : `${sec}秒`;
}

function showToast(message, type = 'info') {
    const container = $('toastContainer');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transition = 'opacity 0.3s';
        setTimeout(() => toast.remove(), 300);
    }, 4000);
}

function escapeHtml(text) {
    if (typeof text !== 'string') text = String(text);
    const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    return text.replace(/[&<>"']/g, m => map[m]);
}

// ==================== 上传逻辑 ====================

const uploadZone = $('uploadZone');
const fileInput = $('fileInput');

uploadZone.addEventListener('click', (e) => {
    if (e.target.tagName !== 'BUTTON') fileInput.click();
});
$('selectFileBtn').addEventListener('click', (e) => {
    e.stopPropagation();
    fileInput.click();
});

// 桌面端拖拽
uploadZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    uploadZone.classList.add('dragover');
});
uploadZone.addEventListener('dragleave', () => uploadZone.classList.remove('dragover'));
uploadZone.addEventListener('drop', (e) => {
    e.preventDefault();
    uploadZone.classList.remove('dragover');
    const file = e.dataTransfer.files[0];
    if (file) handleFileUpload(file);
});

// 移动端触摸支持
uploadZone.addEventListener('touchstart', (e) => {
    e.preventDefault();
}, { passive: false });

fileInput.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (file) handleFileUpload(file);
});

async function handleFileUpload(file) {
    const allowedTypes = ['mp4', 'avi', 'mov', 'mkv', 'wmv', 'flv', 'webm', 'm4v'];
    const ext = file.name.split('.').pop().toLowerCase();
    if (!allowedTypes.includes(ext)) {
        showToast(`不支持的视频格式: .${ext}`, 'error');
        return;
    }

    if (file.size > 500 * 1024 * 1024) {
        showToast('文件大小超过500MB限制', 'error');
        return;
    }

    showToast('正在上传视频...', 'info');

    const formData = new FormData();
    formData.append('video', file);

    try {
        const res = await fetch('/api/upload', { method: 'POST', body: formData });
        const data = await res.json();

        if (data.error) {
            showToast(data.error, 'error');
            return;
        }

        state.fileId = data.file_id;
        state.filePath = data.filepath;
        state.fileName = data.filename;

        // 显示预览
        $('uploadSection').style.display = 'none';
        $('previewSection').style.display = 'block';
        $('resultSection').style.display = 'none';
        $('estimateBox').style.display = 'none';

        $('videoPreview').src = data.filepath;
        $('fileName').textContent = data.filename;
        $('fileSize').textContent = formatFileSize(data.size);
        $('fileDuration').textContent = formatDuration(data.duration);
        $('fileResolution').textContent = data.resolution;
        $('fileFps').textContent = data.fps + ' fps';

        showToast('视频上传成功', 'success');

        // 自动获取预估信息
        fetchEstimate(data.file_id);

    } catch (err) {
        showToast('上传失败: ' + err.message, 'error');
    }
}

// 重新上传
$('reuploadBtn').addEventListener('click', () => {
    $('uploadSection').style.display = 'block';
    $('previewSection').style.display = 'none';
    $('resultSection').style.display = 'none';
    $('progressSection').style.display = 'none';
    state.fileId = null;
    state.filePath = null;
    state.fileName = null;
    fileInput.value = '';
});

// ==================== 预估信息 ====================

async function fetchEstimate(fileId) {
    try {
        const res = await fetch('/api/estimate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ file_id: fileId })
        });
        const data = await res.json();

        if (data.error) return;

        $('estFrames').textContent = data.estimated_frames;
        $('estBatches').textContent = data.estimated_batches;
        $('estTime').textContent = data.estimated_time_min + '分';

        let hint = '';
        if (data.is_long_video) {
            hint = `长视频：${formatDuration(data.duration)}，将分 ${data.estimated_batches} 批分析，预计约 ${data.estimated_time_min} 分钟`;
        } else if (data.estimated_batches > 5) {
            hint = `将分 ${data.estimated_batches} 批分析，预计约 ${data.estimated_time_min} 分钟`;
        }
        $('estimateHint').textContent = hint;
        $('estimateBox').style.display = 'block';

    } catch (err) {
        console.error('获取预估失败:', err);
    }
}

// ==================== 分析逻辑 ====================

$('analyzeBtn').addEventListener('click', async () => {
    if (!state.fileId) {
        showToast('请先上传视频文件', 'error');
        return;
    }

    // 检查API配置
    const configRes = await fetch('/api/config');
    const config = await configRes.json();

    if (!config.api_url || !config.api_key || !config.model_name) {
        showToast('请先配置API信息', 'error');
        openConfigModal();
        return;
    }

    // 显示进度区域
    $('previewSection').style.display = 'none';
    $('progressSection').style.display = 'block';
    $('resultSection').style.display = 'none';

    $('progressBar').style.width = '0%';
    $('progressPercent').textContent = '0%';
    $('progressMessage').textContent = '正在准备分析任务...';
    $('progressBatch').textContent = '';

    try {
        const res = await fetch('/api/analyze', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ file_id: state.fileId, filename: state.fileName })
        });
        const data = await res.json();

        if (data.error) {
            showAnalysisError(data.error);
            return;
        }

        pollAnalysisStatus(data.task_id);
    } catch (err) {
        showAnalysisError('请求分析失败: ' + err.message);
    }
});

function pollAnalysisStatus(taskId) {
    if (state.taskPollingId) clearInterval(state.taskPollingId);

    state.taskPollingId = setInterval(async () => {
        try {
            const res = await fetch(`/api/status/${taskId}`);
            const data = await res.json();

            if (data.error) {
                clearInterval(state.taskPollingId);
                state.taskPollingId = null;
                showAnalysisError(data.error);
                return;
            }

            // 更新进度
            if (data.progress !== undefined) {
                $('progressBar').style.width = data.progress + '%';
                $('progressPercent').textContent = data.progress + '%';
            }
            if (data.message) {
                $('progressMessage').textContent = data.message;
            }
            // 显示批次进度
            if (data.current_batch && data.total_batches) {
                $('progressBatch').textContent = `批次 ${data.current_batch} / ${data.total_batches}`;
            }

            if (data.status === 'completed') {
                clearInterval(state.taskPollingId);
                state.taskPollingId = null;
                showResults(data);
            } else if (data.status === 'error') {
                clearInterval(state.taskPollingId);
                state.taskPollingId = null;
                showAnalysisError(data.error || '分析失败');
            }
        } catch (err) {
            clearInterval(state.taskPollingId);
            state.taskPollingId = null;
            showAnalysisError('状态查询失败: ' + err.message);
        }
    }, 1500);
}

function showAnalysisError(message) {
    $('progressSection').style.display = 'none';
    $('resultSection').style.display = 'block';
    $('resultSection').innerHTML = `
        <div class="error-result">
            <h3>分析失败</h3>
            <p>${escapeHtml(message)}</p>
        </div>
    `;
}

// ==================== 结果展示 ====================

function showResults(taskData) {
    $('progressSection').style.display = 'none';
    $('resultSection').style.display = 'block';

    const result = taskData.result;
    if (!result) {
        showAnalysisError('分析结果为空');
        return;
    }

    if (result.error) {
        showAnalysisError(result.error);
        return;
    }

    const behaviors = result.behaviors || [];
    const isUnparsed = result.unparsed;
    const batchErrors = result.batch_errors;

    // 批次错误警告
    let batchWarningHtml = '';
    if (batchErrors && batchErrors.length > 0) {
        batchWarningHtml = `
            <details class="batch-warnings">
                <summary>有 ${batchErrors.length} 批分析失败（已跳过，不影响其他批次）</summary>
                <ul>
                    ${batchErrors.map(e => `<li>${escapeHtml(e)}</li>`).join('')}
                </ul>
            </details>
        `;
    }

    if (isUnparsed) {
        renderRawResponse(result.raw, taskData, batchWarningHtml);
        return;
    }

    if (behaviors.length === 0) {
        renderSafeResult(taskData, batchWarningHtml);
    } else {
        renderUnsafeBehaviors(behaviors, taskData, batchWarningHtml);
    }
}

function renderSafeResult(taskData, batchWarningHtml = '') {
    const metaText = taskData.frame_count
        ? `分析了 ${taskData.frame_count} 帧，${taskData.batch_count ? taskData.batch_count + ' 批，' : ''}时长 ${formatDuration(taskData.duration)}`
        : '';

    $('resultSection').innerHTML = `
        ${batchWarningHtml}
        <div class="result-header">
            <div class="result-header-icon success">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/>
                    <polyline points="22 4 12 15.01 9 12.01"/>
                </svg>
            </div>
            <div class="result-header-text">
                <h3>未发现不安全行为</h3>
                <p>${metaText || '视频分析完成，所有行为均符合安全规范'}</p>
            </div>
        </div>
        <div class="safe-result">
            <div class="safe-result-icon">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/>
                    <polyline points="22 4 12 15.01 9 12.01"/>
                </svg>
            </div>
            <h3>安全状态良好</h3>
            <p>未在视频中检测到任何不安全行为</p>
        </div>
    `;
}

function renderUnsafeBehaviors(behaviors, taskData, batchWarningHtml = '') {
    const metaText = taskData.frame_count
        ? `分析了 ${taskData.frame_count} 帧，${taskData.batch_count ? taskData.batch_count + ' 批，' : ''}时长 ${formatDuration(taskData.duration)}`
        : '';

    let html = batchWarningHtml + `
        <div class="result-header">
            <div class="result-header-icon danger">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/>
                    <line x1="12" y1="9" x2="12" y2="13"/>
                    <line x1="12" y1="17" x2="12.01" y2="17"/>
                </svg>
            </div>
            <div class="result-header-text">
                <h3>发现 ${behaviors.length} 项不安全行为</h3>
                <p>${metaText || '请查看下方详细分析结果'}</p>
            </div>
        </div>
    `;

    behaviors.forEach((b, i) => {
        const severity = (b.severity || '中').trim();
        const severityClass = severity.includes('高') ? 'high'
            : severity.includes('低') ? 'low' : 'medium';
        const severityText = severity.includes('高') ? '高风险'
            : severity.includes('低') ? '低风险' : '中风险';

        const timestamp = b.suggested_timestamp !== undefined && b.suggested_timestamp !== null
            ? b.suggested_timestamp : '';

        html += `
            <div class="behavior-card severity-${severityClass}">
                <div class="behavior-index">${i + 1}</div>
                <div class="behavior-content">
                    <div class="behavior-top">
                        <span class="behavior-type">${escapeHtml(b.type || '未知行为')}</span>
                        <span class="severity-badge ${severityClass}">${severityText}</span>
                    </div>
                    <div class="behavior-desc">${escapeHtml(b.description || '无描述')}</div>
                    ${timestamp ? `
                        <div class="behavior-time">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <circle cx="12" cy="12" r="10"/>
                                <polyline points="12 6 12 12 16 14"/>
                            </svg>
                            约第 ${escapeHtml(String(timestamp))} 秒
                        </div>
                    ` : ''}
                </div>
            </div>
        `;
    });

    $('resultSection').innerHTML = html;
}

function renderRawResponse(rawText, taskData, batchWarningHtml = '') {
    $('resultSection').innerHTML = batchWarningHtml + `
        <div class="result-header">
            <div class="result-header-icon warning">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <circle cx="12" cy="12" r="10"/>
                    <line x1="12" y1="8" x2="12" y2="12"/>
                    <line x1="12" y1="16" x2="12.01" y2="16"/>
                </svg>
            </div>
            <div class="result-header-text">
                <h3>分析完成（需人工查看）</h3>
                <p>AI返回的内容未能自动解析为标准格式，请查看下方原始响应</p>
            </div>
        </div>
        <div class="behavior-card">
            <div class="behavior-content">
                <div class="raw-response-label">AI 原始响应：</div>
                <div class="raw-response">${escapeHtml(rawText || '无内容')}</div>
            </div>
        </div>
    `;
}

// ==================== API配置弹窗 ====================

function openConfigModal() { $('configModal').style.display = 'flex'; }
function closeConfigModal() { $('configModal').style.display = 'none'; }

$('openConfigBtn').addEventListener('click', openConfigModal);
$('closeConfigBtn').addEventListener('click', closeConfigModal);
$('cancelConfigBtn').addEventListener('click', closeConfigModal);

$('configModal').addEventListener('click', (e) => {
    if (e.target === $('configModal')) closeConfigModal();
});

$('saveConfigBtn').addEventListener('click', async () => {
    const config = {
        api_url: $('apiUrl').value.trim(),
        api_key: $('apiKey').value.trim(),
        model_name: $('modelName').value.trim(),
        frame_interval: parseFloat($('frameInterval').value) || 2,
        max_frames: parseInt($('maxFrames').value) || 1000,
        batch_size: parseInt($('batchSize').value) || 10,
        custom_prompt: $('customPrompt').value.trim()
    };

    if (!config.api_url || !config.api_key || !config.model_name) {
        showToast('请填写API地址、密钥和模型名称', 'error');
        return;
    }

    try {
        const res = await fetch('/api/config', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(config)
        });
        const data = await res.json();
        if (data.success) {
            showToast('配置保存成功', 'success');
            closeConfigModal();
            // 如果已上传视频，重新获取预估
            if (state.fileId) fetchEstimate(state.fileId);
        } else {
            showToast(data.error || '保存失败', 'error');
        }
    } catch (err) {
        showToast('保存失败: ' + err.message, 'error');
    }
});

$('testApiBtn').addEventListener('click', async () => {
    const config = {
        api_url: $('apiUrl').value.trim(),
        api_key: $('apiKey').value.trim(),
        model_name: $('modelName').value.trim()
    };

    if (!config.api_url || !config.api_key || !config.model_name) {
        showToast('请填写完整的API地址、密钥和模型名称', 'error');
        return;
    }

    const btn = $('testApiBtn');
    btn.disabled = true;
    btn.textContent = '测试中...';

    try {
        const res = await fetch('/api/test', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(config)
        });
        const data = await res.json();
        if (data.success) {
            showToast('API连接测试成功', 'success');
        } else {
            showToast(data.error || '连接测试失败', 'error');
        }
    } catch (err) {
        showToast('测试失败: ' + err.message, 'error');
    } finally {
        btn.disabled = false;
        btn.textContent = '测试连接';
    }
});

// ==================== 历史记录 ====================

function openHistoryModal() { $('historyModal').style.display = 'flex'; }
function closeHistoryModal() { $('historyModal').style.display = 'none'; }

$('historyBtn').addEventListener('click', () => {
    openHistoryModal();
    loadHistory();
});
$('closeHistoryBtn').addEventListener('click', closeHistoryModal);
$('historyModal').addEventListener('click', (e) => {
    if (e.target === $('historyModal')) closeHistoryModal();
});

async function loadHistory() {
    $('historyList').innerHTML = '<p class="history-empty">加载中...</p>';

    try {
        const res = await fetch('/api/history');
        const data = await res.json();

        if (!data.results || data.results.length === 0) {
            $('historyList').innerHTML = '<p class="history-empty">暂无历史记录</p>';
            return;
        }

        let html = '';
        data.results.forEach(item => {
            const badgeClass = item.behavior_count > 0 ? 'danger' : 'success';
            const badgeText = item.behavior_count > 0
                ? `${item.behavior_count}项不安全`
                : '无不安全行为';

            html += `
                <div class="history-item" data-task-id="${item.task_id}">
                    <div class="history-item-info">
                        <div class="history-item-name">${escapeHtml(item.filename)}</div>
                        <div class="history-item-meta">
                            <span>${escapeHtml(item.timestamp)}</span>
                            <span>${formatDuration(item.duration)}</span>
                            <span>${item.frame_count}帧</span>
                        </div>
                    </div>
                    <span class="history-item-badge ${badgeClass}">${badgeText}</span>
                </div>
            `;
        });

        $('historyList').innerHTML = html;

        // 点击查看详情
        document.querySelectorAll('.history-item').forEach(el => {
            el.addEventListener('click', () => {
                const taskId = el.dataset.taskId;
                loadHistoryDetail(taskId);
            });
        });

    } catch (err) {
        $('historyList').innerHTML = '<p class="history-empty">加载失败</p>';
    }
}

async function loadHistoryDetail(taskId) {
    closeHistoryModal();

    $('uploadSection').style.display = 'none';
    $('previewSection').style.display = 'none';
    $('progressSection').style.display = 'none';
    $('resultSection').style.display = 'block';

    $('resultSection').innerHTML = '<p class="history-empty">加载中...</p>';

    try {
        const res = await fetch(`/api/history/${taskId}`);
        const data = await res.json();

        if (data.error) {
            showAnalysisError(data.error);
            return;
        }

        // 构造taskData格式
        const taskData = {
            frame_count: data.frame_count,
            duration: data.duration,
            batch_count: data.batch_count,
            result: data.result
        };

        showResults(taskData);

    } catch (err) {
        showAnalysisError('加载历史记录失败: ' + err.message);
    }
}

// ==================== 初始化 ====================

async function loadConfig() {
    try {
        const res = await fetch('/api/config');
        const config = await res.json();
        $('apiUrl').value = config.api_url || '';
        $('apiKey').value = config.api_key || '';
        $('modelName').value = config.model_name || '';
        $('frameInterval').value = config.frame_interval || 2;
        $('maxFrames').value = config.max_frames || 1000;
        $('batchSize').value = config.batch_size || 10;
        $('customPrompt').value = config.custom_prompt || '';
    } catch (err) {
        console.error('加载配置失败:', err);
    }
}

loadConfig();

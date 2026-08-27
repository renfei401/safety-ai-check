#!/bin/bash
# ============================================================
# 安全AI检测系统 - 一键部署脚本
# 作用：重新安装依赖 + 配置supervisord + 启动服务
# 用法：bash /workspace/setup.sh
# ============================================================

set -e

echo "===== 1. 安装Python依赖 ====="
pip3 install --break-system-packages --ignore-installed blinker 2>&1 | tail -1
pip3 install --break-system-packages flask opencv-python requests 2>&1 | tail -1
echo "依赖安装完成"

echo ""
echo "===== 2. 验证依赖 ====="
python3 -c "import flask; print(f'Flask OK')" || { echo "Flask安装失败"; exit 1; }
python3 -c "import cv2; print(f'OpenCV OK')" || { echo "OpenCV安装失败"; exit 1; }
python3 -c "import requests; print(f'requests OK')" || { echo "requests安装失败"; exit 1; }

echo ""
echo "===== 3. 检查SSH密钥 ====="
if [ ! -f /data/user/work/tunnel_key ]; then
    echo "生成新的SSH密钥..."
    ssh-keygen -t ed25519 -f /data/user/work/tunnel_key -N "" -C "safety-ai-tunnel"
    echo "SSH密钥已生成"
else
    echo "SSH密钥已存在"
fi

echo ""
echo "===== 4. 配置supervisord ====="
python3 -c "
import shutil
with open('/app/supervisord.conf', 'r') as f:
    original = f.read()
if 'safety-ai-web' in original:
    print('supervisord配置已存在')
else:
    new_programs = '''
[program:safety-ai-web]
command=python3 /workspace/app.py
directory=/workspace
autostart=true
autorestart=true
startretries=999
startsecs=3
stdout_logfile=/var/log/tool/safety-ai-web.stdout.log
stderr_logfile=/var/log/tool/safety-ai-web.stderr.log
stdout_logfile_maxbytes=50MB
stderr_logfile_maxbytes=50MB
stdout_logfile_backups=3
stderr_logfile_backups=3
environment=PYTHONUNBUFFERED=\"1\",PYTHONPATH=\"/workspace\"

[program:safety-ai-tunnel]
command=python3 /data/user/work/tunnel_watchdog.py
directory=/data/user/work
autostart=true
autorestart=true
startretries=999
startsecs=5
stdout_logfile=/var/log/tool/safety-ai-tunnel.stdout.log
stderr_logfile=/var/log/tool/safety-ai-tunnel.stderr.log
stdout_logfile_maxbytes=50MB
stderr_logfile_maxbytes=50MB
stdout_logfile_backups=3
stderr_logfile_backups=3
environment=PYTHONUNBUFFERED=\"1\"
'''
    shutil.copy('/app/supervisord.conf', '/app/supervisord.conf.bak')
    with open('/app/supervisord.conf', 'w') as f:
        f.write(original + new_programs)
    print('supervisord配置已添加')
"

echo ""
echo "===== 5. 重载supervisord ====="
supervisorctl reread 2>&1 || true
supervisorctl update 2>&1 || true
supervisorctl restart safety-ai-web safety-ai-tunnel 2>&1 || true
sleep 5

echo ""
echo "===== 6. 服务状态 ====="
supervisorctl status 2>&1

echo ""
echo "===== 7. 当前公网URL ====="
cat /data/user/work/current_tunnel_url.txt 2>/dev/null || echo "URL未生成（请等待几秒后重试）"

echo ""
echo "===== 部署完成 ====="
echo "本地访问: http://localhost:5000"
echo "公网访问: 查看上面的URL"

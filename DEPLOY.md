# AI安全行为检测系统 - 云部署指南

## 部署文件清单

以下文件已准备好，在 `/workspace` 目录中：
- `app.py` - Flask后端
- `templates/index.html` - 前端页面
- `static/style.css` - 样式
- `static/app.js` - 前端逻辑
- `requirements.txt` - Python依赖
- `Dockerfile` - Docker部署配置
- `render.yaml` - Render.com部署配置

---

## 方案一：Render.com（推荐，最简单）

### 步骤

1. **注册GitHub账号**（如果已有跳过）
   - 打开 https://github.com/signup
   - 注册免费账号

2. **上传代码到GitHub**
   - 在GitHub创建新仓库（New Repository），名称随意，设为Public
   - 将 `/workspace` 目录下的所有文件上传到仓库
   - 或者用命令行：
     ```bash
     cd /workspace
     git init
     git add .
     git commit -m "AI安全检测系统"
     git remote add origin https://github.com/你的用户名/你的仓库名.git
     git push -u origin main
     ```

3. **注册Render.com账号**
   - 打开 https://render.com/signup
   - 用GitHub账号登录

4. **部署**
   - 在Render.com点击 New → Web Service
   - 连接你的GitHub仓库
   - Render会自动读取 `render.yaml` 配置
   - 点击 Create Web Service
   - 等待部署完成（约2-5分钟）

5. **获得固定URL**
   - 部署完成后，Render会给你一个URL：`https://safety-ai-check.onrender.com`
   - 这个URL永久不变！可以分享给任何人！

### 免费额度
- 750小时/月（足够24/7运行约31天）
- 512MB内存
- 15分钟无访问会休眠，有访问自动唤醒（几秒延迟）

---

## 方案二：Fly.io（不休眠，更稳定）

### 步骤

1. **注册Fly.io账号**
   - 打开 https://fly.io/signup
   - 注册免费账号

2. **安装flyctl CLI**
   ```bash
   curl -L https://fly.io/install.sh | sh
   ```

3. **认证登录**
   ```bash
   flyctl auth login
   ```

4. **部署**
   ```bash
   cd /workspace
   flyctl launch --image python:3.11-slim
   flyctl deploy
   ```

5. **获得固定URL**
   - 部署完成后获得 `https://safety-ai-check.fly.dev`
   - 永久不变，不休眠

### 免费额度
- 3个共享VM
- 256MB内存
- 不休眠

---

## 部署后使用

1. 打开你的固定URL
2. 点击右上角"API配置"
3. 填入你的AI模型API信息（地址、密钥、模型名称）
4. 上传视频，开始分析

## 注意事项
- 云平台内存有限，建议帧间隔设为3-5秒，每批10帧
- 视频文件不要超过100MB
- API配置保存在云端，重启不丢失

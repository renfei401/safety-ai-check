FROM python:3.11-slim

# 安装系统依赖（OpenCV需要）
RUN apt-get update && apt-get install -y \
    libgl1-mesa-glx \
    libglib1.0-0 \
    ffmpeg \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# 安装Python依赖
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# 复制应用代码
COPY app.py .
COPY templates/ templates/
COPY static/ static/

# 创建上传目录
RUN mkdir -p uploads analysis_results

# 环境变量
ENV PORT=5000
ENV PYTHONUNBUFFERED=1

# 暴露端口
EXPOSE 5000

# 启动命令
CMD ["python", "app.py"]

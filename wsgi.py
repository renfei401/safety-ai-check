# PythonAnywhere WSGI 配置文件
# 将此文件内容复制到 PythonAnywhere 的 WSGI 配置文件中
# 路径: /home/你的用户名/safety-ai-check/wsgi.py
# 在 PythonAnywhere 的 Web 页面中设置 WSGI 配置文件路径指向此文件

import sys
import os

# 添加项目目录到Python路径
project_home = '/home/REPLACE_USERNAME/safety-ai-check'
if project_home not in sys.path:
    sys.path.insert(0, project_home)

# 切换到项目目录
os.chdir(project_home)

# 导入Flask应用
from app import app as application  # noqa

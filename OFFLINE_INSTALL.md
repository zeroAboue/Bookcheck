# 离线安装指南

本文档说明如何在没有互联网连接的环境中安装和运行此项目。

## 准备工作

在有网络的机器上，已经为你准备好了以下文件：

1. `pdf-ai-analyzer-1.0.0.tgz` - 完整的项目包
2. `node_modules.tar.gz` - 所有依赖包（推荐使用）
3. `offline_packages/` - 单独的依赖包（备用方案）
4. `npm-shrinkwrap.json` - 依赖锁定文件

## 方法一：使用 node_modules.tar.gz（推荐）

这是最简单快速的方法：

### 步骤 1: 复制文件到目标机器

将以下文件复制到目标机器：
- `pdf-ai-analyzer-1.0.0.tgz`
- `node_modules.tar.gz`

### 步骤 2: 解压项目

```bash
# 解压项目文件
tar -xzf pdf-ai-analyzer-1.0.0.tgz
cd package

# 解压 node_modules
tar -xzf ../node_modules.tar.gz
```

### 步骤 3: 配置环境

创建 `.env` 文件：

```bash
# API配置
API_URL=http://localhost:8000/v1/chat/completions
API_KEY=your-api-key-here

# 服务器配置
PORT=3000

# 模型配置
MODEL_NAME=Qwen2-VL-7B-Instruct
```

### 步骤 4: 启动服务

Windows:
```bash
start.bat
```

Linux/Mac:
```bash
node server.js
```

## 方法二：使用 npm 离线安装

如果方法一不可行，可以使用 npm 的离线安装功能。

### 步骤 1: 复制文件

将整个项目目录（包括 `offline_packages/` 和 `npm-shrinkwrap.json`）复制到目标机器。

### 步骤 2: 离线安装依赖

```bash
# 进入项目目录
cd bookcheck

# 从本地 tgz 文件安装
npm install --offline --cache ./offline_packages
```

或者手动安装每个包：

```bash
npm install ./offline_packages/axios-1.13.5.tgz
npm install ./offline_packages/dotenv-17.2.4.tgz
npm install ./offline_packages/express-5.2.1.tgz
npm install ./offline_packages/multer-2.0.2.tgz
npm install ./offline_packages/pdf-poppler-0.2.3.tgz
```

### 步骤 3: 配置和启动

同方法一的步骤 3 和 4。

## 系统要求

### Node.js

- 版本: >= 16.0.0
- 下载地址: https://nodejs.org/

如果目标机器没有 Node.js，需要：
1. 在有网络的机器下载对应系统的 Node.js 安装包
2. 复制到目标机器并安装

### Poppler（PDF 处理工具）

项目依赖 Poppler 来转换 PDF 为图片。

#### Windows 安装

1. 下载 Poppler for Windows: https://github.com/oschwartz10612/poppler-windows/releases/
2. 解压到 `C:\Program Files\poppler`
3. 添加到系统 PATH: `C:\Program Files\poppler\Library\bin`

#### Linux 安装

```bash
# Ubuntu/Debian
sudo apt-get install poppler-utils

# CentOS/RHEL
sudo yum install poppler-utils
```

#### Mac 安装

```bash
brew install poppler
```

## 验证安装

### 检查 Node.js

```bash
node --version
# 应该显示 v16.0.0 或更高版本
```

### 检查 Poppler

```bash
pdftoppm -v
# 应该显示 Poppler 版本信息
```

### 检查依赖

```bash
npm list
# 应该显示所有依赖已安装，无错误
```

## 启动服务

### Windows

双击 `start.bat` 或在命令行运行：
```bash
start.bat
```

### Linux/Mac

```bash
node server.js
```

服务启动后，访问: http://localhost:3000

## 常见问题

### 1. 找不到 pdftoppm 命令

**原因**: Poppler 未安装或未添加到 PATH

**解决方案**:
- 确认 Poppler 已安装
- Windows: 检查环境变量 PATH 是否包含 Poppler 的 bin 目录
- Linux/Mac: 运行 `which pdftoppm` 检查是否在 PATH 中

### 2. npm install 失败

**原因**: 某些依赖可能有原生模块需要编译

**解决方案**:
- 使用方法一（node_modules.tar.gz），避免重新编译
- 或者确保目标机器有编译工具（Windows: Visual Studio Build Tools, Linux: build-essential）

### 3. 端口被占用

**错误**: `Error: listen EADDRINUSE: address already in use :::3000`

**解决方案**:
- 修改 `.env` 文件中的 `PORT` 值
- 或者关闭占用 3000 端口的程序

### 4. API 连接失败

**错误**: 分析时提示连接错误

**解决方案**:
- 检查 `.env` 中的 `API_URL` 是否正确
- 确认本地大模型服务已启动
- 测试 API 连接: `curl http://localhost:8000/v1/models`

## 文件清单

完整的离线安装包应包含：

```
bookcheck/
├── pdf-ai-analyzer-1.0.0.tgz    # 项目主包
├── node_modules.tar.gz           # 依赖包（推荐）
├── npm-shrinkwrap.json           # 依赖锁定
├── offline_packages/             # 单独的依赖包（备用）
│   ├── axios-1.13.5.tgz
│   ├── dotenv-17.2.4.tgz
│   ├── express-5.2.1.tgz
│   ├── multer-2.0.2.tgz
│   └── pdf-poppler-0.2.3.tgz
└── OFFLINE_INSTALL.md            # 本文档
```

## 技术支持

如遇到其他问题，请检查：
1. Node.js 版本是否符合要求
2. Poppler 是否正确安装
3. 所有依赖是否完整安装
4. 本地大模型服务是否正常运行

---

最后更新: 2026-02-12

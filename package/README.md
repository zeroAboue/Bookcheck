# 规格书AI检测系统

一个基于AI的智能规格书错误检测系统，能够自动识别规格书中的拼写、逻辑、语义和计算错误。

## 功能特点

- **PDF文档上传**: 支持拖拽上传PDF格式的规格书
- **智能文本提取**: 自动提取PDF中的文本内容
- **AI智能分析**: 使用MaxKB AI进行深度分析
- **信息提取**: 自动提取产品信息、技术规格、材料等关键信息
- **错误检测**: 检测以下类型的错误：
  - 拼写错误（红色标记）
  - 逻辑错误（红色标记）
  - 语义错误（红色标记）
  - 计算错误（红色标记）
  - 格式问题（黄色标记）
- **三栏布局**: 清晰的界面设计，左中右三栏分别显示文档、信息和错误

## 安装步骤

1. 安装依赖：
```bash
npm install
```

2. 配置API Key：
   - 复制 `.env.example` 为 `.env`
   - 在 `.env` 文件中填入您的 MaxKB API Key
   - 获取API Key: https://console.anthropic.com/

```bash
cp .env.example .env
# 编辑 .env 文件，填入您的 API Key
```

3. 启动服务：
```bash
npm start
```

4. 打开浏览器访问：
```
http://localhost:3001
```

## 使用方法

1. **上传PDF**: 点击或拖拽PDF文件到左侧上传区域
2. **查看内容**: 上传后自动显示PDF文本内容
3. **开始分析**: 点击右上角"开始分析"按钮
4. **查看结果**:
   - 中间栏显示提取的关键信息
   - 右侧栏显示检测到的错误和建议

## 技术栈

- **前端**: HTML5, CSS3, JavaScript
- **PDF处理**: PDF.js
- **后端**: Node.js, Express
- **AI引擎**: MaxKB API

## 项目结构

```
bookcheck/
├── index.html          # 主页面
├── style.css           # 样式文件
├── app.js             # 前端逻辑
├── server.js          # 后端服务器
├── package.json       # 项目配置
├── .env.example       # 环境变量模板
└── README.md          # 说明文档
```

## 注意事项

- 需要有效的 MaxKB API Key
- 建议使用现代浏览器（Chrome, Firefox, Edge等）
- PDF文件大小建议不超过10MB
- 首次分析可能需要10-30秒，请耐心等待

## 开发模式

使用 nodemon 进行开发（自动重启）：
```bash
npm run dev
```

## 许可证

MIT License

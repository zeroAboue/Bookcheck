require('dotenv').config();
const express = require('express');
const multer = require('multer');
const pdfParse = require('pdf-parse');
const axios = require('axios');
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = 3001;

// 中间件配置
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));
app.use(express.static('.'));

// 配置文件上传
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 50 * 1024 * 1024 } // 50MB限制
});

// AI API 配置（OpenAI兼容接口）
const API_KEY = process.env.API_KEY;
const API_BASE_URL = process.env.API_BASE_URL;

// PDF文本提取端点
app.post('/extract-text', upload.single('file'), async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ success: false, error: '未上传文件' });
        }

        const data = await pdfParse(req.file.buffer);
        res.json({ success: true, text: data.text });
    } catch (error) {
        console.error('PDF解析错误:', error);
        res.status(500).json({ success: false, error: 'PDF解析失败', details: error.message });
    }
});

// 调用AI API（OpenAI兼容接口）
async function callAI(text) {
    if (!API_BASE_URL || !API_KEY) {
        throw new Error('缺少 API_BASE_URL 或 API_KEY 配置');
    }

    const url = `${API_BASE_URL}/chat/completions`;

    const response = await axios.post(url, {
        model: process.env.API_MODEL || 'qwen-plus',
        messages: [
            {
                role: 'user',
                content: text
            }
        ],
        stream: false,
        // 降低幻觉的参数配置
        temperature: 0.1,        // 降低随机性，使输出更确定和保守（范围 0-2，默认 1）
        top_p: 0.8,             // 降低采样范围，只考虑概率最高的 token（范围 0-1，默认 1）
        frequency_penalty: 0.2, // 减少重复内容（范围 -2 到 2）
        presence_penalty: 0.1   // 鼓励谈论新话题（范围 -2 到 2）
    }, {
        headers: {
            'Authorization': `Bearer ${API_KEY}`,
            'Content-Type': 'application/json'
        },
        timeout: 600000, // 增加到600秒（10分钟）
        maxContentLength: Infinity,
        maxBodyLength: Infinity
    });

    if (response.data && response.data.choices && response.data.choices[0]) {
        return response.data.choices[0].message.content;
    }

    throw new Error('API 调用失败');
}

async function callAIStream(text, onDelta) {
    if (!API_BASE_URL || !API_KEY) {
        throw new Error('Missing API_BASE_URL or API_KEY');
    }

    const url = `${API_BASE_URL}/chat/completions`;

    const response = await axios.post(url, {
        model: process.env.API_MODEL || 'qwen-plus',
        messages: [
            {
                role: 'user',
                content: text
            }
        ],
        stream: true,
        temperature: 0.1,
        top_p: 0.8,
        frequency_penalty: 0.2,
        presence_penalty: 0.1
    }, {
        headers: {
            'Authorization': `Bearer ${API_KEY}`,
            'Content-Type': 'application/json'
        },
        responseType: 'stream',
        timeout: 600000,
        maxContentLength: Infinity,
        maxBodyLength: Infinity
    });

    return new Promise((resolve, reject) => {
        let buffer = '';
        let fullText = '';

        response.data.on('data', chunk => {
            buffer += chunk.toString('utf8');
            const lines = buffer.split('\n');
            buffer = lines.pop() || '';

            for (const line of lines) {
                const trimmed = line.trim();
                if (!trimmed.startsWith('data:')) continue;
                const data = trimmed.replace(/^data:\s*/, '');
                if (data === '[DONE]') {
                    resolve(fullText);
                    return;
                }
                try {
                    const payload = JSON.parse(data);
                    const delta = payload.choices?.[0]?.delta?.content;
                    if (delta) {
                        fullText += delta;
                        if (onDelta) onDelta(delta);
                    }
                } catch (error) {
                    // ignore malformed chunks
                }
            }
        });

        response.data.on('error', reject);
        response.data.on('end', () => resolve(fullText));
    });
}

function parseAIResponse(aiResponse) {
    let result;
    try {
        const jsonMatch = aiResponse.match(/```json\s*([\s\S]*?)\s*```/) ||
                        aiResponse.match(/```\s*([\s\S]*?)\s*```/) ||
                        [null, aiResponse];

        const jsonStr = jsonMatch[1] || aiResponse;
        result = JSON.parse(jsonStr.trim());

        if (!result.extractedInfo) {
            result.extractedInfo = {};
        }
        if (!result.errors) {
            result.errors = [];
        }

        console.log('Parsed summary:');
        console.log('- productInfo:', result.extractedInfo.productInfo ? 'has data' : 'empty');
        console.log('- structuralDimensions:', result.extractedInfo.structuralDimensions ? 'has data' : 'empty');
        console.log('- materials:', result.extractedInfo.materials ? 'has data' : 'empty');
        console.log('- errors count:', result.errors.length);
    } catch (parseError) {
        console.error('JSON parse failed:', parseError);
        console.log('Raw AI response:', aiResponse);
        throw new Error('AI response is not valid JSON');
    }
    return result;
}


// 文本分析端点（调用MaxKB）

function buildPrompt(text) {
    return `你是一个专业的产品规格书分析专家。请仔细分析以下规格书内容，完成两个任务：

任务1：提取关键信息
请从规格书中提取以下9个主要字段的信息，并以JSON格式返回：

1. productInfo（产品信息）- 包含产品名称、型号、版本等基本信息
2. structuralDimensions（结构尺寸）- 包含长度、宽度、高度、厚度等尺寸信息
3. materials（材料信息）- 包含导体材料、绝缘材料、护套材料等
4. physicalProperties（物理特性）- 包含重量、密度、工作温度等物理参数
5. electricalProperties（电气特性）- 包含额定电压、额定电流、阻抗等电气参数
6. printingInfo（印字信息）- 包含印字内容、位置、方式等
7. versionHistory（版本变更信息）- 包含版本号、变更日期、变更内容等
8. approvalInfo（审批信息）- 包含审批人、审核人、日期等
9. specifications（技术规格）- 其他重要的技术规格和参数

提取规则：
- 如果某个字段在规格书中没有相关信息，请返回空对象{}或空数组[]
- 对于表格数据，请保持表格结构，使用数组对象格式
- 对于列表数据，使用数组格式
- 保留原文中的单位和数值
- 如果发现图片中的信息与文字描述不一致，请在对应字段中标注"图片: [图片信息], 文字: [文字信息]"

任务2：检测错误
请检测规格书中的以下类型错误：
1. 拼写错误 - 错别字、英文拼写错误
2. 逻辑错误 - 数据前后矛盾、不合理的数值
3. 语义错误 - 表达不清、术语使用不当
4. 计算错误 - 数值计算错误、单位换算错误
5. 格式错误 - 格式不统一、缺少必要信息

对于每个错误，请提供：
- type: 错误类型
- severity: 严重程度（error/warning）
- description: 错误描述
- location: 错误位置（如果能确定）
- suggestion: 修改建议（如果有）

请严格按照以下JSON格式返回结果：
{
  "extractedInfo": {
    "productInfo": {},
    "structuralDimensions": {},
    "materials": {},
    "physicalProperties": {},
    "electricalProperties": {},
    "printingInfo": {},
    "versionHistory": [],
    "approvalInfo": {},
    "specifications": {}
  },
  "errors": [
    {
      "type": "错误类型",
      "severity": "error或warning",
      "description": "错误描述",
      "location": "错误位置",
      "suggestion": "修改建议"
    }
  ]
}

规格书内容：
${text}`;
}

function writeSse(res, event, data) {
    res.write(`event: ${event}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
}

app.post('/analyze-stream', async (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    if (res.flushHeaders) res.flushHeaders();

    try {
        const { text } = req.body;
        if (!text) {
            writeSse(res, 'error', { message: 'Missing text input' });
            res.end();
            return;
        }

        console.log('Streaming AI analysis...');
        const prompt = buildPrompt(text);
        writeSse(res, 'status', { message: 'AI request sent, waiting for response...' });

        const aiResponse = await callAIStream(prompt, delta => {
            writeSse(res, 'delta', { text: delta });
        });

        writeSse(res, 'status', { message: 'AI response received, parsing...' });
        const result = parseAIResponse(aiResponse);
        writeSse(res, 'result', { success: true, data: result });
    } catch (error) {
        console.error('Stream analyze failed:', error);
        writeSse(res, 'error', { message: error.message || 'Stream error' });
    } finally {
        res.end();
    }
});

app.post('/analyze', async (req, res) => {
    try {
        const { text } = req.body;

        if (!text) {
            return res.status(400).json({ success: false, error: '未提供文本内容' });
        }

        console.log('正在调用 AI API 进行分析...');

        // 构建AI提示词
        const prompt = buildPrompt(text);

        // 调用AI API
        const aiResponse = await callAI(prompt);
        console.log('AI响应完成');
        console.log('AI响应内容:', aiResponse);

        // 解析AI响应
        const result = parseAIResponse(aiResponse);

        res.json({
            success: true,
            data: result
        });

    } catch (error) {
        console.error('分析失败:', error);
        res.status(500).json({
            success: false,
            error: '分析过程出错',
            details: error.message
        });
    }
});

// 启动服务器
const server = app.listen(PORT, async () => {
    console.log(`服务器运行在 http://localhost:${PORT}`);
    console.log('\nAI API配置:');
    console.log('- API_BASE_URL:', API_BASE_URL);
    console.log('- API_KEY:', API_KEY ? '已配置' : '未配置');

    // 验证API连接
    if (!API_KEY || !API_BASE_URL) {
        console.log('\n警告: 缺少API配置');
        console.log('请在 .env 文件中配置 API_BASE_URL 和 API_KEY');
        return;
    }

    console.log('\n正在验证 AI API 连接...');

    try {
        await callAI('测试连接');
        console.log('✓ AI API 连接成功');
    } catch (error) {
        console.log('✗ API连接失败:', error.message);
        console.log('✗ 错误详情:', error.response?.data || error.message);
    }
});

// 设置服务器超时时间为 60 分钟（3600秒）
server.timeout = 3600000;
server.keepAliveTimeout = 3600000;
server.headersTimeout = 3650000;

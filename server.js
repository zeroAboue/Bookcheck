require('dotenv').config();
const express = require('express');
const multer = require('multer');
const pdfPoppler = require('pdf-poppler'); // 替换了 pdf-img-convert
const axios = require('axios');
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = 3001;

// ==========================================
// 1. 配置区域
// ==========================================

app.use(express.json({ limit: '200mb' }));
app.use(express.urlencoded({ limit: '200mb', extended: true }));
app.use(express.static('.'));

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 50 * 1024 * 1024 }
});

const API_CONFIG = {
    BASE_URL: process.env.API_BASE_URL || 'http://192.168.130.21:40234/v1',
    KEY: process.env.API_KEY || 'sk-no-key-required',
    MODEL: process.env.API_MODEL || '/models/Qwen3-VL-32B-Instruct-NVF'
};

// ==========================================
// 2. 核心工具函数 (针对 pdf-poppler 重写)
// ==========================================

/**
 * 将 PDF Buffer 转换为 Base64 图片数组
 * 使用 pdf-poppler (基于文件系统操作)
 */
async function convertPdfToImages(pdfBuffer) {
    // 定义临时文件路径
    const tempDir = path.join(__dirname, 'temp_processing');
    const tempPdfPath = path.join(tempDir, `temp_${Date.now()}.pdf`);
    
    // 确保临时目录存在
    if (!fs.existsSync(tempDir)) {
        fs.mkdirSync(tempDir);
    }

    try {
        // 1. pdf-poppler 需要读取物理文件，所以先把 Buffer 写入硬盘
        fs.writeFileSync(tempPdfPath, pdfBuffer);

        const opts = {
            format: 'png',
            out_dir: tempDir,
            out_prefix: `img_${Date.now()}`,
            scale: 4096,  // 大幅提高分辨率，确保文字清晰
            page: null // null 表示转换所有页面
        };

        console.log('正在调用本地 PDF 转换工具...');
        
        // 2. 执行转换 (这会生成 img_timestamp-1.png, img_timestamp-2.png ...)
        await pdfPoppler.convert(tempPdfPath, opts);

        // 3. 读取生成的图片文件
        const files = fs.readdirSync(tempDir)
            .filter(f => f.startsWith(opts.out_prefix) && f.endsWith('.png'));

        // 排序，防止页面顺序错乱 (例如 page-10 排在 page-2 前面)
        files.sort((a, b) => {
            const getNum = (name) => {
                const match = name.match(/-(\d+)\.png$/);
                return match ? parseInt(match[1]) : 0;
            };
            return getNum(a) - getNum(b);
        });

        // 4. 转为 Base64 并收集
        const base64Images = files.map(file => {
            const filePath = path.join(tempDir, file);
            const imgBuffer = fs.readFileSync(filePath);
            return imgBuffer.toString('base64');
        });

        console.log(`转换成功，生成了 ${base64Images.length} 张图片`);
        return base64Images;

    } catch (error) {
        console.error('PDF 转换失败:', error);
        throw new Error('PDF 转换失败: 可能是缺少 Poppler 环境或文件损坏');
    } finally {
        // 5. 清理战场：删除所有临时文件
        try {
            // 删除临时 PDF
            if (fs.existsSync(tempPdfPath)) fs.unlinkSync(tempPdfPath);
            
            // 删除生成的图片
            const allFiles = fs.readdirSync(tempDir);
            allFiles.forEach(f => {
                // 只删除本次生成的相关文件，防止误删并发请求的文件
                if (f.includes('temp_') || f.includes('img_')) {
                    fs.unlinkSync(path.join(tempDir, f));
                }
            });
        } catch (cleanupErr) {
            console.warn('临时文件清理失败 (非致命错误):', cleanupErr.message);
        }
    }
}

/**
 * 构建多模态 Vision Prompt
 */
function buildMultimodalMessage(base64Images) {
    const promptText = `你是一个资深的线缆行业产品规格书审核专家。请仔细查看随附的规格书图片。


任务要求：
1. **提取关键信息**：请尽可能全面地提取以下所有字段，并以 JSON 格式返回：
   - productInfo: 产品型号、产品名称、版本号、制造商、客户名称等

   - structuralDimensions: **仅从结构图（带尺寸标注线和箭头的工程图）中提取**
     * 识别规则：
       - 仔细查看每条标注线指向的位置和对应的数值
       - 横向标注（水平方向）通常是宽度尺寸
       - 纵向标注（垂直方向）通常是高度尺寸
       - 外被宽度 > 地线间隔 > 内被宽度 > 绝缘外径 > 导体直径（尺寸递减规律）
       - 外被高度 > 内被高度 > 绝缘外径 > 导体直径（尺寸递减规律）
       - 每个标注都要独立识别，不要从表格复制数值
       - 地线间隔是两个最小的圆的间隔
     * 需要提取：绝缘外径、内被高、内被宽、外被高、外被宽、导体位置间隔、地线位置间隔、地线偏移要求等

   - tableDimensions: **仅从表格（文字列表形式）中提取**
     * 识别规则：
       - 如果尺寸用"*"或"×"连接（如"2.6*1.51"），需要拆分为宽和高两个独立数值
       - 内被尺寸格式示例："2.6*1.51" → 内被宽=2.6, 内被高=1.51
       - 内被尺寸格式示例："2.0*2.51" → 内被宽=2.51, 内被高=2.0
       - 外被尺寸格式示例："3.2*2.1" → 外被宽=3.2, 外被高=2.1
       - 保留完整的公差标注（如"±0.08"），有点公差是在左侧的括号内，如（±0.05mm），提取时一并把公差提取出来，添加到数值后面，如2.5±0.05
       - 尺寸大的通常是宽度，尺寸小的通常是高度，但请根据实际标注位置和数值关系进行判断
     * 需要提取：地线尺寸、导体直径、导体型号、绝缘外径、内被宽、内被高、外被宽、外被高等

   - materials: 导体材料、绝缘材料、内被材料、外被材料、地线材料等
   - physicalProperties: 颜色、重量、工作温度范围、阻燃等级、环保等级、弯曲半径等物理特性
   - electricalProperties: 额定电压、绝缘电阻、耐压强度、20℃ 直流电阻、差分阻抗、延迟、对内延时差等电气特性
   - printingInfo: 印字内容、印字位置、印字颜色等
   - versionHistory: 版本变更记录、修订日期、修订内容
   - approvalInfo: 审批人、审批日期、审批状态

**关键注意事项**：
- structuralDimensions 和 tableDimensions 必须完全独立提取，禁止互相复制
- 表格中的"*"或"×"连接的尺寸必须拆分成独立的长和宽
- 结构图中每个标注线都要仔细识别，根据标注位置判断是哪个尺寸

2. **错误检测**：请详细检查并报告以下类型的错误，每个错误必须包含完整信息：
   - 拼写错误：检查是否有拼写错误，单词的拼写常见的错误（很重要）
   - 单位错误：检查单位使用是否正确和统一
   - 数值错误：检查数值是否合理（电压不应为负数，尺寸不应为零等）
   - **尺寸不一致**：对比结构图与表格的对应尺寸
     * **错误级别（severity: "error"）**：主数值明显不同时报告
       - 示例：结构图1.56 vs 表格1.51（主数值不同）
     * **警告级别（severity: "warning"）**：公差缺失或不一致时报告
       - 示例：结构图"2.6±0.08" vs 表格"2.6"（缺少公差）
       - 示例：结构图"2.6" vs 表格"2.6±0.08"（缺少公差）
       - 示例：结构图"2.6±0.08" vs 表格"2.6±0.05"（公差不同）
     * **不报告**：主数值相同且公差一致
       - 示例：结构图"2.6±0.08" vs 表格"2.6±0.08"（完全一致）
   - 格式问题：检查格式是否规范

请返回纯 JSON 格式（严禁包含任何前导或后续文字）：
{
  "extractedInfo": {
    "productInfo": { "产品型号": "", "产品名称": "", "版本": "", "制造商": "", "客户名称": "" },
    "structuralDimensions": {
      "绝缘外径": "",
      "内被高": "",
      "内被宽": "",
      "外被高": "",
      "外被宽": "",
      "导体位置间隔": "",
      "地线位置间隔": "",
      "地线偏移要求": ""
    },
    "tableDimensions": {
      "地线尺寸": "",
      "导体直径": "",
      "导体型号": "",
      "绝缘外径": "",
      "内被宽": "",
      "内被高": "",
      "外被宽": "",
      "外被高": ""
    },
    "materials": { "导体材料": "", "绝缘材料": "", "内被材料": "", "外被材料": "", "地线材料": "" },
    "physicalProperties": { "颜色": "", "阻燃等级": "", "环保等级": "", "工作温度": "", "弯曲半径": "", "重量": "" },
    "electricalProperties": { "额定电压": "", "20℃直流电阻": "", "差分阻抗": "", "对内延时差": "", "耐压强度": "", "绝缘电阻": "", "延迟": "" },
    "printingInfo": { "印字内容": "", "印字位置": "", "印字颜色": "" },
    "versionHistory": [{ "版本": "", "日期": "", "修订内容": "" }],
    "approvalInfo": { "审批人": "", "日期": "", "状态": "" }
  },
  "errors": [
    {
      "severity": "error",
      "type": "拼写错误",
      "description": "制造商名称拼写错误：'Anlna' 应为 'Anlan'",
      "location": "产品信息区域",
      "suggestion": "请修正为正确拼写 'Anlan'"
    },
    {
      "severity": "error",
      "type": "尺寸不一致",
      "description": "结构图标注外被宽为1.56，但表格中显示为1.51",
      "location": "结构图与表格对比",
      "suggestion": "请核对正确数值，确保图纸与表格一致"
    }，
    {
      "severity": "warning",
      "type": "公差不一致",
      "description": "结构图标注外被宽为1.3±0.05，但表格中显示为1.3±0.08",
      "location": "结构图与表格对比",
      "suggestion": "请核对公差，确保图纸与表格一致"
    }

  ]
}

注意：如果结构图和表格的主要数值一致（如一个是2.6±0.08，一个是2.6），则不要在errors中报告。`;
    const content = [
        { type: "text", text: promptText }
    ];

    base64Images.forEach((base64Str) => {
        content.push({
            type: "image_url",
            image_url: {
                url: `data:image/png;base64,${base64Str}`
            }
        });
    });

    return [{ role: "user", content: content }];
}

/**
 * 调用 AI
 */
async function callVisionAI(messages) {
    const url = `${API_CONFIG.BASE_URL}/chat/completions`;
    console.log(`正在请求本地模型: ${API_CONFIG.MODEL}`);

    try {
        const response = await axios.post(url, {
            model: API_CONFIG.MODEL,
            messages: messages,
            max_tokens: 12288,
            temperature: 0.2,        // 降至0.1
            top_p: 1,              // 只考虑概率最高的10%词汇
            frequency_penalty: 0,  // 减少重复
            presence_penalty: 0,    // 同上，不惩罚重复内容
            stream: false
        }, {
            headers: {
                'Authorization': `Bearer ${API_CONFIG.KEY}`,
                'Content-Type': 'application/json'
            },
            timeout: 600000 // 10分钟超时
        });

        if (response.data?.choices?.[0]) {
            return response.data.choices[0].message.content;
        }
        throw new Error('API 返回数据格式异常');

    } catch (error) {
        console.error('API Error:', error.response?.data || error.message);
        throw error;
    }
}

function parseAIResponse(text) {
    try {
        const match = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
        const jsonStr = match ? match[1] : text;
        return JSON.parse(jsonStr);
    } catch (e) {
        return { raw_response: text, error: "JSON 解析失败", extractedInfo: {}, errors: [] };
    }
}

// ==========================================
// 3. 路由处理
// ==========================================

app.post('/analyze', upload.single('file'), async (req, res) => {
    try {
        if (!req.file) return res.status(400).json({ success: false, error: '请上传 PDF' });

        console.log(`\n=== 开始处理: ${req.file.originalname} ===`);

        // 1. PDF 转图片 (使用 pdf-poppler)
        const allImages = await convertPdfToImages(req.file.buffer);

        // 2. 截取前 5 页 (保护本地显存)
        const MAX_PAGES = 5; 
        const imagesToAnalyze = allImages.slice(0, MAX_PAGES);
        
        console.log(`发送前 ${imagesToAnalyze.length} 页给 AI 分析...`);

        // 3. AI 分析
        const messages = buildMultimodalMessage(imagesToAnalyze);
        const aiRawText = await callVisionAI(messages);
        
        // 4. 结果返回
        const result = parseAIResponse(aiRawText);
        res.json({ success: true, data: result });

    } catch (error) {
        console.error('处理失败:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

app.listen(PORT, () => {
    console.log(`\n🚀 服务器运行在: http://localhost:${PORT}`);
    console.log(`📂 临时文件目录: ${path.join(__dirname, 'temp_processing')}`);
});
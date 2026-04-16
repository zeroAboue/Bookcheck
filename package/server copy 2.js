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

// 创建必要的目录
const UPLOAD_DIR = path.join(__dirname, 'uploads');
const IMAGES_DIR = path.join(__dirname, 'converted_images');
const RESULTS_DIR = path.join(__dirname, 'analysis_results');

[UPLOAD_DIR, IMAGES_DIR, RESULTS_DIR].forEach(dir => {
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }
});

// 配置 multer 保存上传的文件
const upload = multer({
    storage: multer.diskStorage({
        destination: (req, file, cb) => {
            cb(null, UPLOAD_DIR);
        },
        filename: (req, file, cb) => {
            const timestamp = Date.now();
            const originalName = Buffer.from(file.originalname, 'latin1').toString('utf8');
            cb(null, `${timestamp}_${originalName}`);
        }
    }),
    limits: { fileSize: 50 * 1024 * 1024 }
});

const API_CONFIG = {
    BASE_URL: process.env.API_BASE_URL || '[http://192.168.130.21:11434](http://192.168.130.21:11434)',
    KEY: process.env.API_KEY || 'sk-no-key-required',
    MODEL: process.env.API_MODEL || 'qwen3.5:35b'
};

// ==========================================
// 2. 核心工具函数 (针对 pdf-poppler 重写)
// ==========================================

/**
 * 将 PDF Buffer 转换为 Base64 图片数组
 * 使用 pdf-poppler (基于文件系统操作)
 */
async function convertPdfToImages(pdfBuffer, originalFilename) {
    // 定义临时文件路径
    const timestamp = Date.now();
    const tempPdfPath = path.join(UPLOAD_DIR, `temp_${timestamp}.pdf`);

    // 使用安全的目录名（只保留时间戳，避免特殊字符问题）
    const outputDir = path.join(IMAGES_DIR, `${timestamp}`);

    // 确保输出目录存在
    if (!fs.existsSync(outputDir)) {
        fs.mkdirSync(outputDir, { recursive: true });
    }

    // 保存原始文件名到目录中的 info.json
    fs.writeFileSync(path.join(outputDir, 'info.json'), JSON.stringify({
        originalFilename: originalFilename,
        timestamp: new Date().toISOString()
    }, null, 2));

    try {
        // 1. pdf-poppler 需要读取物理文件，所以先把 Buffer 写入硬盘
        fs.writeFileSync(tempPdfPath, pdfBuffer);

        const opts = {
            format: 'png',
            out_dir: outputDir,
            out_prefix: `page`,
            scale: 4096,  // 大幅提高分辨率，确保文字清晰
            page: null // null 表示转换所有页面
        };

        console.log('正在调用本地 PDF 转换工具...');

        // 2. 执行转换 (这会生成 page-1.png, page-2.png ...)
        await pdfPoppler.convert(tempPdfPath, opts);

        // 3. 读取生成的图片文件
        const files = fs.readdirSync(outputDir)
            .filter(f => f.startsWith(opts.out_prefix) && f.endsWith('.png'));

        // 排序，防止页面顺序错乱
        files.sort((a, b) => {
            const getNum = (name) => {
                const match = name.match(/-(\d+)\.png$/);
                return match ? parseInt(match[1]) : 0;
            };
            return getNum(a) - getNum(b);
        });

        // 4. 转为 Base64 并收集
        const base64Images = files.map(file => {
            const filePath = path.join(outputDir, file);
            const imgBuffer = fs.readFileSync(filePath);
            return imgBuffer.toString('base64');
        });

        console.log(`转换成功，生成了 ${base64Images.length} 张图片，保存在: ${outputDir}`);

        // 删除临时PDF文件
        if (fs.existsSync(tempPdfPath)) fs.unlinkSync(tempPdfPath);

        return { base64Images, imageDir: outputDir };

    } catch (error) {
        console.error('PDF 转换失败:', error);
        // 清理临时文件
        if (fs.existsSync(tempPdfPath)) fs.unlinkSync(tempPdfPath);
        throw new Error('PDF 转换失败: 可能是缺少 Poppler 环境或文件损坏');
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

   - structuralDimensions: **仅从结构图（带尺寸标注线和箭头的工程图）中提取，结构图在左上角第一个大的矩形框内**
     * 识别规则：
       - 仔细查看每条标注线指向的位置和对应的数值
       - 结构图下方标注通常是宽度尺寸，通常包含：包带宽度 ，地线位置间隔 ， 内被宽度，导体位置间隔
       - 结构图侧向标注通常是高度尺寸，通常包含：包带高度，内被高度，绝缘外径
       - 包带宽度 > 地线位置间隔 > 内被宽度 > 导体位置间隔 （尺寸递减规律）
       - 包带高度 > 内被高度 > 绝缘外径 （尺寸递减规律）
       - 每个标注都要独立识别，不要从表格复制数值
       - 地线位置间隔是两个最小的圆的间隔，这个值夹在包带宽度和内被宽度之间
     * 需要提取：绝缘外径、内被高度、内被宽度、包带高度、包带宽度、导体位置间隔、地线位置间隔、地线偏移要求等

   - tableDimensions: **仅从表格（文字列表形式）中提取**
     * 识别规则：
       - 如果尺寸用"*"或"×"连接（如"2.6*1.51"），需要拆分为宽和高两个独立数值
       - 内被尺寸格式示例："2.0*2.51" → 内被宽=2.51, 内被高=2.0
       - 包带尺寸格式示例："3.2*2.1" → 包带宽=3.2, 包带高=2.1
       - 保留完整的公差标注（如"±0.08"），有点公差是在左侧的括号内，如（±0.05mm），提取时一并把公差提取出来，添加到数值后面，如2.5±0.05
       - 尺寸大的通常是宽度，尺寸小的通常是高度，但请根据实际标注位置和数值关系进行判断
     * 需要提取：地线尺寸、导体直径、导体型号、绝缘外径、内被宽、内被高、包带宽、包带高等

   - materials: 导体材料、绝缘材料、内被材料、包带材料、地线材料等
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

在输出 JSON 之前，你可以先一步步写下你的分析和思考过程。思考完成后，请务必将最终结果放在标准的 json 代码块中。：
{
  "extractedInfo": {
    "productInfo": { "产品型号": "", "产品名称": "", "版本": "", "制造商": "", "客户名称": "" },
    "structuralDimensions": {
      "绝缘外径": "",
      "内被高": "",
      "内被宽": "",
      "包带高": "",
      "包带宽": "",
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
      "包带高": "",
      "包带宽": ""
    },
    "materials": { "导体材料": "", "绝缘材料": "", "内被材料": "", "包带材料": "", "地线材料": "" },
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
      "description": "结构图标注包带宽为1.56，但表格中显示为1.51",
      "location": "结构图与表格对比",
      "suggestion": "请核对正确数值，确保图纸与表格一致"
    },
    {
      "severity": "warning",
      "type": "公差不一致",
      "description": "结构图标注包带宽为1.3±0.05，但表格中显示为1.3±0.08",
      "location": "结构图与表格对比",
      "suggestion": "请核建议公差，确保图纸与表格一致"
    }

  ]
}

注意：如果结构图和表格的主要数值一致（如一个是2.6±0.08，一个是2.6），则不要在errors中报告。`;
    
    // 【修改一】：增加强硬的上下文阻断提示语，明确告知 AI 这是一个无记忆的新任务
    const resetContextInstruction = "【系统级指令：完全重置上下文缓存。这是一个全新的、与之前毫无关联的独立任务，请彻底忽略之前的任何信息。】\n\n";

    const content = [
        { type: "text", text: resetContextInstruction + promptText }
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
/**
 * 调用 AI (流式输出 + 实时打印思考过程 + 测速)
 */
/**
 * 调用 AI (流式输出 + 实时打印思考过程 + 测速) - 适配 ModelScope / 标准 OpenAI 接口
 */
async function callVisionAI(messages) {
    const url = `${API_CONFIG.BASE_URL}/v1/chat/completions`; // 注意：标准接口通常带有 /v1，请根据你的 ModelScope 服务实际路由调整
    console.log(`正在请求 ModelScope 服务: ${API_CONFIG.MODEL}`);
    console.log(`\n================ AI 实时解析中 ================`);
    
    const startTime = Date.now();
    let fullContent = "";
    let promptTokens = 0;
    let completionTokens = 0;
    let isThinking = false;
    try {
        const response = await axios.post(url, {
            model: API_CONFIG.MODEL,
            messages: messages,
            max_tokens: 20000, 
            
            // --- 👇 核心修改区域：专治 Qwen 等开源模型的复读机病 👇 ---
            temperature: 0.2,            // 稍微调高一点点，0.1 太容易陷入死循环
            top_p: 0.8,                  // Qwen 模型更适合 0.8 左右的 top_p
            repetition_penalty: 1.1,     // 绝大多数 ModelScope/vLLM 后端支持这个参数，这是防复读的杀手锏
            
            // 把下面这两个 OpenAI 标准参数注释掉或删掉，防止与 repetition_penalty 冲突导致算法异常
            // frequency_penalty: 0.3,   
            // presence_penalty: 0.3,    
            // --- 👆 核心修改区域结束 👆 ---
            
            stream: true, 
            stream_options: { include_usage: true }
        }, {
            headers: {
                'Authorization': `Bearer ${API_CONFIG.KEY}`,
                'Content-Type': 'application/json'
            },
            responseType: 'stream', 
            timeout: 1200000 
        });
        // 监听流式数据
        return new Promise((resolve, reject) => {
            response.data.on('data', chunk => {
                const lines = chunk.toString().split('\n').filter(line => line.trim() !== '');
                
                for (const line of lines) {
                    if (line === 'data: [DONE]') continue;
                    if (line.startsWith('data: ')) {
                        try {
                            const parsed = JSON.parse(line.replace('data: ', ''));
                            const deltaObj = parsed.choices?.[0]?.delta || {};

                            // 1. 提取并打印“深度思考”过程 (如果你的 Qwen 模型支持 reasoning_content)
                            const reasoning = deltaObj.reasoning_content || "";
                            if (reasoning) {
                                process.stdout.write(`\x1b[90m${reasoning}\x1b[0m`);
                            }
                            
                            // 2. 提取并打印“正式回复”内容
                            const delta = deltaObj.content || "";
                            if (delta) {
                                process.stdout.write(delta); 
                                fullContent += delta;
                            }

                            // 3. 拦截最后一块的 usage 数据
                            if (parsed.usage) {
                                promptTokens = parsed.usage.prompt_tokens || 0;
                                completionTokens = parsed.usage.completion_tokens || 0;
                            }
                        } catch (e) {
                            // 忽略单个 chunk 的解析错误，防止流式输出中断
                        }
                    }
                }
            });

            response.data.on('end', () => {
                console.log(`\n\n===============================================\n`);
                
                const endTime = Date.now();
                const durationSeconds = (endTime - startTime) / 1000;
                const tps = completionTokens > 0 ? (completionTokens / durationSeconds).toFixed(2) : 0;

                console.log(`⏱️ [模型性能测速报告]`);
                console.log(`- 总耗时: ${durationSeconds.toFixed(2)} 秒`);
                if (completionTokens > 0) {
                    console.log(`- 阅读前置Token (Prompt): ${promptTokens}`);
                    console.log(`- 生成回复Token (Completion): ${completionTokens}`);
                    console.log(`🚀 极限生成速度: ${tps} tokens/s`);
                }
                console.log(`===============================================\n`);

                resolve({
                    text: fullContent,
                    metrics: {
                        duration_seconds: durationSeconds,
                        prompt_tokens: promptTokens,
                        completion_tokens: completionTokens,
                        tps: parseFloat(tps)
                    }
                });
            });

            response.data.on('error', err => {
                reject(err);
            });
        });

    } catch (error) {
        let errorMsg = error.message;
        if (error.response) {
            console.error(`\n❌ API 拒绝了请求，HTTP 状态码: ${error.response.status}`);
            // ModelScope 后端通常会返回很详细的报错信息在 data 里
            if (error.response.data) {
                // 流式错误信息可能是一个 Buffer，尝试转码打印
                const errorData = error.response.data.toString();
                console.error(`详细错误信息: ${errorData}`);
                errorMsg = `API 请求失败: ${errorData}`;
            }
        } else {
            console.error('\n❌ API 网络/配置错误:', error.message);
        }
        throw new Error(errorMsg);
    }
}

/**
 * 增强型 JSON 解析
 */
function parseAIResponse(text) {
    if (!text) return { error: "无返回内容", extractedInfo: {}, errors: [] };
    
    try {
        // 【修改三】：安全写法，防止代码在此网页界面上意外断裂
        const match = text.match(/[`]{3}(?:json)?\s*([\s\S]*?)\s*[`]{3}/);
        const jsonStr = match ? match[1].trim() : text.trim();
        return JSON.parse(jsonStr);
    } catch (e) {
        console.warn("JSON 正则解析失败，尝试清洗文本截取大括号...");
        try {
            // 简单的回退容错：强制寻找首尾的括号
            const start = text.indexOf('{');
            const end = text.lastIndexOf('}');
            if (start !== -1 && end !== -1) {
                return JSON.parse(text.substring(start, end + 1));
            }
        } catch (err) {}
        
        return { 
            raw_response: text, 
            error: "JSON 解析失败", 
            extractedInfo: {}, 
            errors: [] 
        };
    }
}

// ==========================================
// 3. 路由处理
// ==========================================

app.post('/analyze', upload.single('file'), async (req, res) => {
    const timestamp = Date.now();
    let originalName = '';
    let pdfPath = '';
    let imageDir = '';

    try {
        if (!req.file) return res.status(400).json({ success: false, error: '请上传 PDF' });

        originalName = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
        pdfPath = req.file.path;

        console.log(`\n=== 开始处理: ${originalName} (已开启完全独立模式) ===`);
        console.log(`PDF 保存路径: ${pdfPath}`);

        // 1. PDF 转图片 (使用 pdf-poppler)
        const pdfBuffer = fs.readFileSync(pdfPath);
        const { base64Images: allImages, imageDir: imgDir } = await convertPdfToImages(pdfBuffer, originalName);
        imageDir = imgDir;

        // 2. 截取前 1 页 (保护本地显存)
        const MAX_PAGES = 1;
        const imagesToAnalyze = allImages.slice(0, MAX_PAGES);

        console.log(`图片保存目录: ${imageDir}`);
        console.log(`发送前 ${imagesToAnalyze.length} 页给 AI 分析...`);

      // 3. AI 分析
        const messages = buildMultimodalMessage(imagesToAnalyze);
        const aiResult = await callVisionAI(messages); // 现在它返回的是 { text: "...", metrics: {...} }

        // 4. 结果返回
        const result = parseAIResponse(aiResult.text); // 必须加上 .text
        
        // 顺便把牛逼的测速数据也塞进最终结果里
        result.performance = aiResult.metrics;

        // 5. 保存分析结果
        const resultFile = path.join(RESULTS_DIR, `${timestamp}_${path.parse(originalName).name}_result.json`);
        fs.writeFileSync(resultFile, JSON.stringify({
            timestamp: new Date().toISOString(),
            filename: originalName,
            pdfPath: pdfPath,
            imageDir: imageDir,
            result: result
        }, null, 2));

        console.log(`分析结果已保存: ${resultFile}`);

        res.json({
            success: true,
            data: result,
            savedFiles: {
                pdf: pdfPath,
                images: imageDir,
                result: resultFile
            }
        });

    } catch (error) {
        console.error('处理失败:', error);

        // 保存错误日志
        const errorFile = path.join(RESULTS_DIR, `${timestamp}_${path.parse(originalName).name}_error.json`);
        fs.writeFileSync(errorFile, JSON.stringify({
            timestamp: new Date().toISOString(),
            filename: originalName,
            pdfPath: pdfPath,
            imageDir: imageDir,
            error: error.message,
            stack: error.stack
        }, null, 2));

        console.log(`错误日志已保存: ${errorFile}`);

        res.status(500).json({ success: false, error: error.message });
    }
});
  

app.listen(PORT, () => {
    console.log(`\n🚀 服务器运行在: http://localhost:${PORT}`);
    console.log(`📂 临时文件目录: ${path.join(__dirname, 'temp_processing')}`);
    
});
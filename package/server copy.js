require('dotenv').config();
const express = require('express');
const multer = require('multer');
const pdfPoppler = require('pdf-poppler');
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
    BASE_URL: process.env.API_BASE_URL || 'http://192.168.130.21:11434',
    KEY: process.env.API_KEY || 'sk-no-key-required',
    MODEL: process.env.API_MODEL || 'qwen3.5:35b'
};

// ==========================================
// ★ 全局 AI 任务排队系统 ★
// ==========================================
class AIQueue {
    constructor() {
        this.queue = [];
        this.isProcessing = false;
    }

    async enqueue(taskFn, taskName) {
        return new Promise((resolve, reject) => {
            console.log(`[排队系统] 任务已加入队列: ${taskName} (当前等待数: ${this.queue.length})`);
            this.queue.push({ taskFn, resolve, reject, taskName });
            this.processNext();
        });
    }

    async processNext() {
        if (this.isProcessing || this.queue.length === 0) return;
        
        this.isProcessing = true;
        const { taskFn, resolve, reject, taskName } = this.queue.shift();
        
        console.log(`\n[排队系统] 🚀 开始执行任务: ${taskName}`);
        try {
            const result = await taskFn();
            resolve(result);
        } catch (error) {
            reject(error);
        } finally {
            console.log(`[排队系统] ✅ 任务完成: ${taskName} (剩余等待: ${this.queue.length})\n`);
            this.isProcessing = false;
            this.processNext();
        }
    }
}
const globalAIQueue = new AIQueue();

// ==========================================
// 2. 核心工具函数
// ==========================================

async function convertPdfToImages(pdfBuffer, originalFilename) {
    const timestamp = Date.now();
    const tempPdfPath = path.join(UPLOAD_DIR, `temp_${timestamp}.pdf`);
    const outputDir = path.join(IMAGES_DIR, `${timestamp}`);

    if (!fs.existsSync(outputDir)) fs.mkdirSync(outputDir, { recursive: true });

    fs.writeFileSync(path.join(outputDir, 'info.json'), JSON.stringify({
        originalFilename: originalFilename,
        timestamp: new Date().toISOString()
    }, null, 2));

    try {
        fs.writeFileSync(tempPdfPath, pdfBuffer);

        const opts = {
            format: 'png',
            out_dir: outputDir,
            out_prefix: `page`,
            scale: 3072,  // 安全分辨率，防止显存崩溃
            page: null 
        };

        console.log('正在调用本地 PDF 转换工具...');
        await pdfPoppler.convert(tempPdfPath, opts);

        const files = fs.readdirSync(outputDir)
            .filter(f => f.startsWith(opts.out_prefix) && f.endsWith('.png'));

        files.sort((a, b) => {
            const matchA = a.match(/-(\d+)\.png$/);
            const matchB = b.match(/-(\d+)\.png$/);
            return (matchA ? parseInt(matchA[1]) : 0) - (matchB ? parseInt(matchB[1]) : 0);
        });

        const base64Images = files.map(file => {
            return fs.readFileSync(path.join(outputDir, file)).toString('base64');
        });

        console.log(`转换成功，生成了 ${base64Images.length} 张图片，保存在: ${outputDir}`);
        if (fs.existsSync(tempPdfPath)) fs.unlinkSync(tempPdfPath);

        return { base64Images, imageDir: outputDir };

    } catch (error) {
        console.error('PDF 转换失败:', error);
        if (fs.existsSync(tempPdfPath)) fs.unlinkSync(tempPdfPath);
        throw new Error('PDF 转换失败: 可能是缺少 Poppler 环境或文件损坏');
    }
}

function buildMultimodalMessage(base64Images) {
    const promptText = `请独立处理每次请求，不要受之前对话的影响。你是一个资深的线缆行业产品规格书审核专家。请仔细查看随附的规格书图片。

任务要求：
1. **提取关键信息**：请尽可能全面地提取以下所有字段，并以 JSON 格式返回：
   - productInfo: 产品型号、产品名称、版本号、制造商、客户名称等

   - structuralDimensions: **仅从结构图（带尺寸标注线和箭头的工程图）中提取，结构图在左上角第一个大的矩形框内**
     * 识别规则：
       - 仔细查看每条标注线指向的位置和对应的数值
       - 这种缆，包带是最外面一层，外被是包带里的一层，所以包带的尺寸是要大于外被的
       - 结构图下方标注通常是宽度尺寸，通常包含：包带宽度 ，地线位置间隔 ， 外被宽度，导体位置间隔
       - 结构图侧向标注通常是高度尺寸，通常包含：包带高度，外被高度，绝缘外径
       - 包带宽度 大于 地线位置间隔 大于 外被宽度 大于导体位置间隔 （尺寸递减规律）
       - 包带高度 大于 外被高度 大于 绝缘外径 （尺寸递减规律）
       - 每个标注都要独立识别，不要从表格复制数值
       - 地线位置间隔是两个最小的圆的间隔，这个值夹在包带宽度和外被宽度之间
     * 需要提取：绝缘外径、外被高度、外被宽度、包带高度、包带宽度、导体位置间隔、地线位置间隔、地线偏移要求等

   - tableDimensions: **仅从表格（文字列表形式）中提取**
     * 识别规则：
       - 如果尺寸用"*"或"×"连接（如"2.6*1.51"），需要拆分为宽和高两个独立数值
       - 外被尺寸格式示例："2.0*2.51" → 外被宽=2.51, 外被高=2.0
       - 包带尺寸格式示例："3.2*2.1" → 包带宽=3.2, 包带高=2.1
       - 保留完整的公差标注（如"±0.08"），有点公差是在左侧的括号内，如（±0.05mm），提取时一并把公差提取出来，添加到数值后面，如2.5±0.05
       - 尺寸大的通常是宽度，尺寸小的通常是高度，但请根据实际标注位置和数值关系进行判断
     * 需要提取：地线尺寸、导体直径、导体型号、绝缘外径、外被宽、外被高、包带宽、包带高等

   - materials: 导体材料、绝缘材料、外被材料、包带材料、地线材料等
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
     * **警告级别（severity: "warning"）**：公差缺失或不一致时报告
     * **不报告**：主数值相同且公差一致

【关键指令】：由于这份规格书非常复杂，为了保证准确率，**请你务必先进行充分的思考和分析**。
你可以先输出你的思考过程。但在思考结束后，**请务必将最终的数据使用 \`\`\`json 和 \`\`\` 包裹起来输出！**
最终的 JSON 必须符合以下格式：
\`\`\`json
{
  "extractedInfo": {
    "productInfo": { "产品型号": "", "产品名称": "", "版本": "", "制造商": "", "客户名称": "" },
    "structuralDimensions": {
      "绝缘外径": "", "外被高": "", "外被宽": "", "包带高": "", "包带宽": "", "导体位置间隔": "", "地线位置间隔": "", "地线偏移要求": ""
    },
    "tableDimensions": {
      "地线尺寸": "", "导体直径": "", "导体型号": "", "绝缘外径": "", "外被宽": "", "外被高": "", "包带高": "", "包带宽": ""
    },
    "materials": { "导体材料": "", "绝缘材料": "", "外被材料": "", "包带材料": "", "地线材料": "" },
    "physicalProperties": { "颜色": "", "阻燃等级": "", "环保等级": "", "工作温度": "", "弯曲半径": "", "重量": "" },
    "electricalProperties": { "额定电压": "", "20℃直流电阻": "", "差分阻抗": "", "对内延时差": "", "耐压强度": "", "绝缘电阻": "", "延迟": "" },
    "printingInfo": { "印字内容": "", "印字位置": "", "印字颜色": "" },
    "versionHistory": [{ "版本": "", "日期": "", "修订内容": "" }],
    "approvalInfo": { "审批人": "", "日期": "", "状态": "" }
  },
  "errors": [
    { "severity": "error", "type": "拼写错误", "description": "...", "location": "...", "suggestion": "..." }
  ]
}
\`\`\`
注意：如果结构图和表格的主要数值一致，则不要在errors中报告。`;

    const resetContextInstruction = "【系统指令：完全重置。这是一个独立的全新任务，必须忽略之前所有的对话记忆。】\n\n";

    // 回退到兼容模式的 content 结构，避免 400 Bad Request
    const content = [];
    base64Images.forEach((base64Str) => {
        content.push({
            type: "image_url",
            image_url: { url: `data:image/png;base64,${base64Str}` }
        });
    });
    
    content.push({ type: "text", text: resetContextInstruction + promptText });

    return [{ role: "user", content: content }];
}

async function callVisionAI(messages) {
    // 回退到兼容的 completions 接口，最稳定
    const url = `${API_CONFIG.BASE_URL}/v1/chat/completions`; 
    console.log(`\n================ AI 实时解析中 ================`);
    console.log(`[AI调用] 正在请求本地模型: ${API_CONFIG.MODEL}`);
    
    const startTime = Date.now();
    let fullContent = "";
    let promptTokens = 0;
    let completionTokens = 0;
    let emptyLoopCount = 0;

    const abortController = new AbortController();

    try {
        const response = await axios.post(url, {
            model: API_CONFIG.MODEL,
            messages: messages,
            max_tokens: 32400, 
            temperature: 0.3,
            top_p: 0.95,
            stream: true, 
            stream_options: { include_usage: true }, 
            seed: Date.now(), 
            options: {
                num_ctx: 16384
            }
        }, {
            headers: {
                'Authorization': `Bearer ${API_CONFIG.KEY}`,
                'Content-Type': 'application/json'
            },
            responseType: 'stream', 
            timeout: 0,
            signal: abortController.signal
        });

        return new Promise((resolve, reject) => {
            response.data.on('data', chunk => {
                const lines = chunk.toString().split('\n').filter(line => line.trim() !== '');
                
                for (const line of lines) {
                    if (line === 'data: [DONE]') continue; 
                    if (line.startsWith('data: ')) {
                        try {
                            const parsed = JSON.parse(line.replace('data: ', ''));
                            const deltaObj = parsed.choices?.[0]?.delta || {};

                            const reasoning = deltaObj.reasoning_content || "";
                            if (reasoning) {
                                process.stdout.write(`\x1b[90m${reasoning}\x1b[0m`);
                            }
                            
                            const delta = deltaObj.content || "";

                            // 防空转机制：监测连续无意义输出
                            if (delta.trim() === "" && delta !== "") {
                                emptyLoopCount++;
                                if (emptyLoopCount > 50 && fullContent.trim() === "") {
                                    console.log(`\n🚨 检测到视觉模块崩溃(持续输出空字符)，立即终止连接！...`);
                                    abortController.abort();
                                    return reject(new Error("API 底层崩坏：模型处理该图片失败并陷入空字符死循环。"));
                                }
                            } else {
                                emptyLoopCount = 0;
                            }

                            if (delta) {
                                process.stdout.write(delta); 
                                fullContent += delta; 
                            }

                            if (parsed.usage) {
                                promptTokens = parsed.usage.prompt_tokens || 0;
                                completionTokens = parsed.usage.completion_tokens || 0;
                            }
                        } catch (e) {
                            // 忽略单个块解析错误
                        }
                    }
                }
            });

            response.data.on('end', () => {
                console.log(`\n\n===============================================\n`);
                
                const endTime = Date.now();
                const durationSeconds = (endTime - startTime) / 1000;
                const tps = completionTokens > 0 ? (completionTokens / durationSeconds).toFixed(2) : 0;

                console.log(`[调试信息] 模型实际输出的前 150 个字符：${JSON.stringify(fullContent.substring(0, 150))}`);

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
        // 捕获并打印出最真实的错误提示，避免只显示 400 Bad Request
        const errorDetails = error.response?.data ? JSON.stringify(error.response.data) : error.message;
        console.error(`\nAPI 请求严重错误: ${errorDetails}`);
        throw new Error(`API 异常: ${errorDetails}`);
    }
}

function parseAIResponse(text) {
    if (!text || text.trim() === "") return { error: "无返回内容", extractedInfo: {}, errors: [] };
    
    try {
        let cleanText = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

        const match = cleanText.match(/[`]{3}(?:json)?\s*([\s\S]*?)\s*[`]{3}/i);
        let jsonStr = match ? match[1].trim() : cleanText.trim();
        
        const start = jsonStr.indexOf('{');
        const end = jsonStr.lastIndexOf('}');
        if (start !== -1 && end !== -1) {
            jsonStr = jsonStr.substring(start, end + 1);
        }

        return JSON.parse(jsonStr);
    } catch (e) {
        console.warn("JSON 正则解析失败，文本不符合格式...");
        return { 
            raw_response: text, 
            error: "JSON 解析失败 (模型可能输出了非标准格式)", 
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
    
    try {
        if (!req.file) return res.status(400).json({ success: false, error: '请上传 PDF' });
        originalName = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
        pdfPath = req.file.path;

        console.log(`\n=== 收到文件上传: ${originalName} ===`);

        const processTask = async () => {
            console.log(`\n--- 独立处理流程开始: ${originalName} ---`);
            
            const { base64Images: allImages, imageDir: imgDir } = await convertPdfToImages(fs.readFileSync(pdfPath), originalName);
            
            const MAX_PAGES = 1;
            const imagesToAnalyze = allImages.slice(0, MAX_PAGES);
            console.log(`发送前 ${imagesToAnalyze.length} 页给 AI 分析...`);

            const messages = buildMultimodalMessage(imagesToAnalyze);
            const aiResult = await callVisionAI(messages); 

            const result = parseAIResponse(aiResult.text);
            
            result.performance = aiResult.metrics;

            const resultFile = path.join(RESULTS_DIR, `${timestamp}_${path.parse(originalName).name}_result.json`);
            fs.writeFileSync(resultFile, JSON.stringify({
                timestamp: new Date().toISOString(),
                filename: originalName,
                pdfPath: pdfPath,
                imageDir: imgDir,
                performance: aiResult.metrics,
                result: result
            }, null, 2));

            return { result, imgDir, resultFile };
        };

        const { result, imgDir, resultFile } = await globalAIQueue.enqueue(processTask, originalName);

        res.json({
            success: true,
            data: result,
            savedFiles: {
                pdf: pdfPath,
                images: imgDir,
                result: resultFile
            }
        });

    } catch (error) {
        console.error('处理流程失败:', error);
        
        const errorFile = path.join(RESULTS_DIR, `${timestamp}_${path.parse(originalName || 'unknown').name}_error.json`);
        fs.writeFileSync(errorFile, JSON.stringify({
            timestamp: new Date().toISOString(),
            filename: originalName,
            error: error.message,
            stack: error.stack
        }, null, 2));

        res.status(500).json({ success: false, error: error.message });
    }
});

app.listen(PORT, () => {
    console.log(`\n🚀 服务器运行在: http://localhost:${PORT}`);
    console.log(`🛡️  已开启单队列模式: 彻底杜绝并发导致的显存崩溃`);
    console.log(`⏱️  已开启测速模块: Token消耗和生成速度将被记录入档`);
});
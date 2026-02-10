// PDF.js worker configuration
pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

let currentFile = null;
let extractedText = '';
let pdfDoc = null;
let currentPage = 1;
let totalPages = 0;
let currentScale = 1.5;

// DOM elements
const uploadArea = document.getElementById('uploadArea');
const fileInput = document.getElementById('fileInput');
const fileInfo = document.getElementById('fileInfo');
const removeFileBtn = document.getElementById('removeFile');
const pdfViewer = document.getElementById('pdfViewer');
const prevPageBtn = document.getElementById('prevPage');
const nextPageBtn = document.getElementById('nextPage');
const pageInfo = document.getElementById('pageInfo');
const zoomInBtn = document.getElementById('zoomIn');
const zoomOutBtn = document.getElementById('zoomOut');
const zoomLevel = document.getElementById('zoomLevel');
const extractedInfo = document.getElementById('extractedInfo');
const errorsList = document.getElementById('errorsList');
const analyzeBtn = document.getElementById('analyzeBtn');
const loadingOverlay = document.getElementById('loadingOverlay');
const debugPanel = document.getElementById('debugPanel');
const debugHeader = document.getElementById('debugHeader');
const toggleDebug = document.getElementById('toggleDebug');
const debugContent = document.getElementById('debugContent');
const debugTabs = document.querySelectorAll('.debug-tab');
const debugRequest = document.getElementById('requestData');
const debugResponse = document.getElementById('responseData');
const debugParsed = document.getElementById('parsedData');
const clearDebugBtn = document.getElementById('clearDebug');
const copyDebugBtn = document.getElementById('copyDebug');

let debugActiveTab = 'request';
let debugOpen = false;
let debugResponseText = '';
let debugUpdatePending = false;

// Upload area click handler
uploadArea.addEventListener('click', () => {
    fileInput.click();
});

// File input change handler
fileInput.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (file) {
        if (file.type === 'application/pdf') {
            handlePDFFile(file);
        } else {
            alert('请上传 PDF 文件');
        }
    }
});

// Drag and drop handlers
uploadArea.addEventListener('dragover', (e) => {
    e.preventDefault();
    uploadArea.classList.add('dragover');
});

uploadArea.addEventListener('dragleave', () => {
    uploadArea.classList.remove('dragover');
});

uploadArea.addEventListener('drop', (e) => {
    e.preventDefault();
    uploadArea.classList.remove('dragover');
    const file = e.dataTransfer.files[0];
    if (file) {
        if (file.type === 'application/pdf') {
            handlePDFFile(file);
        } else {
            alert('请上传 PDF 文件');
        }
    }
});

// PDF navigation handlers
prevPageBtn.addEventListener('click', () => {
    if (currentPage > 1) {
        currentPage--;
        renderPage(currentPage);
    }
});

nextPageBtn.addEventListener('click', () => {
    if (currentPage < totalPages) {
        currentPage++;
        renderPage(currentPage);
    }
});

// Zoom handlers
zoomInBtn.addEventListener('click', () => {
    if (currentScale < 3.0) {
        currentScale += 0.25;
        updateZoomLevel();
        if (pdfDoc) {
            renderPage(currentPage);
        }
    }
});

zoomOutBtn.addEventListener('click', () => {
    if (currentScale > 0.5) {
        currentScale -= 0.25;
        updateZoomLevel();
        if (pdfDoc) {
            renderPage(currentPage);
        }
    }
});

function updateZoomLevel() {
    zoomLevel.textContent = Math.round(currentScale * 100) + '%';
}

// Debug panel handlers
debugHeader.addEventListener('click', () => {
    debugOpen = !debugOpen;
    debugContent.style.display = debugOpen ? 'block' : 'none';
    toggleDebug.textContent = debugOpen ? 'Hide' : 'Show';
});

debugTabs.forEach(tab => {
    tab.addEventListener('click', () => {
        debugTabs.forEach(t => t.classList.remove('active'));
        tab.classList.add('active');
        debugActiveTab = tab.dataset.tab;
        document.querySelectorAll('.debug-tab-content').forEach(content => {
            content.classList.toggle('active', content.id === `debug${capitalize(debugActiveTab)}`);
        });
    });
});

clearDebugBtn.addEventListener('click', () => {
    setDebugText(debugRequest, 'Waiting for request...');
    setDebugText(debugResponse, 'Waiting for response...');
    setDebugText(debugParsed, 'Waiting for parse...');
    debugResponseText = '';
});

copyDebugBtn.addEventListener('click', async () => {
    const active = debugActiveTab === 'request'
        ? debugRequest
        : debugActiveTab === 'response'
            ? debugResponse
            : debugParsed;
    try {
        await navigator.clipboard.writeText(active.textContent || '');
    } catch (error) {
        console.error('Copy debug failed:', error);
    }
});

function setDebugText(el, text) {
    el.textContent = text;
}

function appendDebugResponse(text) {
    debugResponseText += text;
    if (!debugUpdatePending) {
        debugUpdatePending = true;
        requestAnimationFrame(() => {
            setDebugText(debugResponse, debugResponseText || '等待响应...');
            debugUpdatePending = false;
        });
    }
}

function setDebugRequest(payload) {
    setDebugText(debugRequest, JSON.stringify(payload, null, 2));
}

function setDebugParsed(payload) {
    setDebugText(debugParsed, JSON.stringify(payload, null, 2));
}

function capitalize(value) {
    return value ? value.charAt(0).toUpperCase() + value.slice(1) : '';
}

// Remove file handler
removeFileBtn.addEventListener('click', () => {
    resetApp();
});

// Analyze button handler
analyzeBtn.addEventListener('click', async () => {
    if (!extractedText) return;
    loadingOverlay.style.display = 'flex';

    try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 600000);

        const requestPayload = { text: extractedText };
        setDebugRequest({
            endpoint: 'http://localhost:3001/analyze-stream',
            textLength: extractedText.length,
            startedAt: new Date().toISOString(),
            payload: requestPayload
        });
        setDebugText(debugResponse, 'Waiting for response...');
        setDebugText(debugParsed, 'Waiting for parse...');
        debugResponseText = '';

        const result = await analyzeWithStream(requestPayload, controller.signal);
        clearTimeout(timeoutId);

        if (result && result.success) {
            displayExtractedInfo(result.data.extractedInfo);
            displayErrors(result.data.errors);
            setDebugParsed(result.data);
        } else if (result) {
            console.error('Analysis failed:', result);
            setDebugParsed(result);
            alert('Analysis failed: ' + result.error + (result.details ? '\nDetails: ' + result.details : ''));
        }
    } catch (error) {
        console.error('Error:', error);
        setDebugText(debugResponse, 'Error: ' + error.message);
        setDebugText(debugParsed, 'Error: ' + error.message);
        if (error.name === 'AbortError') {
            alert('分析超时，请稍后重试或联系管理员');
        } else {
            alert('分析过程中出现错误: ' + error.message);
        }
    } finally {
        loadingOverlay.style.display = 'none';
    }
});

async function analyzeWithStream(payload, signal) {
    const response = await fetch('http://localhost:3001/analyze-stream', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Accept': 'text/event-stream'
        },
        body: JSON.stringify(payload),
        signal
    });

    if (!response.ok || !response.body) {
        const errorText = await response.text();
        throw new Error(`HTTP ${response.status}: ${errorText || response.statusText}`);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finalResult = null;

    while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let boundary;
        while ((boundary = buffer.indexOf('\n\n')) !== -1) {
            const rawEvent = buffer.slice(0, boundary);
            buffer = buffer.slice(boundary + 2);
            const parsed = parseSseEvent(rawEvent);
            if (!parsed) continue;

            if (parsed.event === 'delta') {
                if (parsed.data && parsed.data.text) {
                    appendDebugResponse(parsed.data.text);
                }
            } else if (parsed.event === 'result') {
                finalResult = parsed.data;
            } else if (parsed.event === 'error') {
                throw new Error(parsed.data?.message || 'AI stream error');
            } else if (parsed.event === 'status') {
                if (parsed.data?.message) {
                    setDebugText(debugResponse, parsed.data.message);
                }
            }
        }
    }

    if (!finalResult) {
        throw new Error('No result from stream');
    }
    return finalResult;
}

function parseSseEvent(rawEvent) {
    if (!rawEvent.trim()) return null;
    const lines = rawEvent.split('\n');
    let event = 'message';
    let data = '';
    for (const line of lines) {
        if (line.startsWith('event:')) {
            event = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
            data += line.slice(5).trim();
        }
    }
    if (!data) return { event, data: null };
    try {
        return { event, data: JSON.parse(data) };
    } catch (error) {
        return { event, data: { text: data } };
    }
}

// Handle PDF file
async function handlePDFFile(file) {
    currentFile = file;
    fileInfo.querySelector('.file-name-header').textContent = file.name;
    fileInfo.style.display = 'flex';
    uploadArea.style.display = 'none';

    // Enable zoom controls
    zoomInBtn.disabled = false;
    zoomOutBtn.disabled = false;
    updateZoomLevel();

    try {
        const arrayBuffer = await file.arrayBuffer();
        pdfDoc = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
        totalPages = pdfDoc.numPages;
        currentPage = 1;

        // Clear previous content
        pdfViewer.innerHTML = '<canvas id="pdfCanvas"></canvas>';

        await renderPage(1);
        pageInfo.textContent = `${currentPage}/${totalPages}`;
        prevPageBtn.disabled = false;
        nextPageBtn.disabled = totalPages === 1;

        extractedText = await extractTextFromPDF(pdfDoc);
        analyzeBtn.disabled = false;
    } catch (error) {
        console.error('Error loading PDF:', error);
        alert(`PDF加载失败: ${error.message}`);
    }
}

// Render PDF page
async function renderPage(pageNum) {
    const page = await pdfDoc.getPage(pageNum);
    const viewport = page.getViewport({ scale: currentScale });
    const canvas = document.getElementById('pdfCanvas');
    const context = canvas.getContext('2d');

    // Set canvas dimensions to match viewport
    canvas.height = viewport.height;
    canvas.width = viewport.width;

    // Clear canvas before rendering
    context.clearRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvasContext: context, viewport: viewport }).promise;
    canvas.classList.add('active');

    pageInfo.textContent = `${pageNum}/${totalPages}`;
    prevPageBtn.disabled = pageNum === 1;
    nextPageBtn.disabled = pageNum === totalPages;

    const placeholder = pdfViewer.querySelector('.placeholder');
    if (placeholder) placeholder.style.display = 'none';

    // Ensure the viewer scrolls to top-left when page changes or zoom changes
    pdfViewer.scrollTop = 0;
    pdfViewer.scrollLeft = 0;
}

// Extract text from PDF with better layout preservation
async function extractTextFromPDF(pdf) {
    let fullText = '';

    for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        const textContent = await page.getTextContent();

        fullText += `\n========== 第${i}页 ==========\n`;

        // Sort items by vertical position (top to bottom), then horizontal (left to right)
        const items = textContent.items.sort((a, b) => {
            const yDiff = Math.abs(a.transform[5] - b.transform[5]);
            // If items are on roughly the same line (within 5 units)
            if (yDiff < 5) {
                return a.transform[4] - b.transform[4]; // Sort by x position
            }
            return b.transform[5] - a.transform[5]; // Sort by y position (top to bottom)
        });

        let currentY = null;
        let lineText = '';

        for (let j = 0; j < items.length; j++) {
            const item = items[j];
            const y = item.transform[5];
            const x = item.transform[4];
            const text = item.str;

            // Check if we're on a new line
            if (currentY === null || Math.abs(y - currentY) > 5) {
                if (lineText.trim()) {
                    fullText += lineText.trim() + '\n';
                }
                lineText = text;
                currentY = y;
            } else {
                // Same line - add spacing if needed
                const prevItem = items[j - 1];
                const prevX = prevItem.transform[4];
                const prevWidth = prevItem.width || 0;
                const gap = x - (prevX + prevWidth);

                // Add appropriate spacing
                if (gap > 20) {
                    lineText += '    ' + text; // Large gap - likely a table column
                } else if (gap > 5) {
                    lineText += ' ' + text; // Normal word spacing
                } else {
                    lineText += text; // No gap - continuous text
                }
            }
        }

        // Add the last line
        if (lineText.trim()) {
            fullText += lineText.trim() + '\n';
        }

        fullText += '\n';
    }

    return fullText;
}

// Display extracted information with tables
function displayExtractedInfo(info) {
    let html = '';

    // 定义标准章节配置
    const sections = [
        { key: 'productInfo', title: 'PRODUCT INFO 产品信息', icon: '📦' },
        { key: 'structuralDimensions', title: 'STRUCTURAL DIMENSIONS 结构尺寸', icon: '📐' },
        { key: 'materials', title: 'MATERIALS 材料信息', icon: '🔧' },
        { key: 'physicalProperties', title: 'PHYSICAL PROPERTIES 物理特性', icon: '⚡' },
        { key: 'electricalProperties', title: 'ELECTRICAL PROPERTIES 电气特性', icon: '🔌' },
        { key: 'printingInfo', title: 'PRINTING INFO 印字信息', icon: '🖨️' },
        { key: 'versionHistory', title: 'VERSION HISTORY 版本变更信息', icon: '📝' },
        { key: 'approvalInfo', title: 'APPROVAL INFO 审批信息', icon: '✅' },
        { key: 'specifications', title: 'SPECIFICATIONS 技术规格', icon: '📏' }
    ];

    // 遍历所有章节
    sections.forEach(section => {
        const data = info[section.key];

        if (!data) return;

        // 处理数组类型数据
        if (Array.isArray(data) && data.length > 0) {
            // 检查是否是表格数据（数组的第一个元素是对象）
            if (typeof data[0] === 'object' && !Array.isArray(data[0])) {
                // 这是表格数据，显示为完整表格
                const tableHeaders = Object.keys(data[0]);
                html += `
                    <div class="info-section">
                        <h4>${section.icon} ${section.title}</h4>
                        <table class="info-table">
                            <thead>
                                <tr>
                                    ${tableHeaders.map(h => `<th>${escapeHtml(h)}</th>`).join('')}
                                </tr>
                            </thead>
                            <tbody>
                                ${data.map(row => `
                                    <tr>
                                        ${tableHeaders.map(h => {
                                            const cellValue = String(row[h] || '-');
                                            const hasComparison = (cellValue.includes('图片:') && cellValue.includes('文字:')) ||
                                                                 (cellValue.includes('截面图') && cellValue.includes('文字:')) ||
                                                                 (cellValue.includes('图片:') && cellValue.includes('截面图'));
                                            const cellClass = hasComparison ? 'info-value info-value-compare' : 'info-value';
                                            return `<td class="${cellClass}">${escapeHtml(cellValue)}</td>`;
                                        }).join('')}
                                    </tr>
                                `).join('')}
                            </tbody>
                        </table>
                    </div>
                `;
            } else {
                // 普通数组数据（字符串列表）
                html += `
                    <div class="info-section">
                        <h4>${section.icon} ${section.title}</h4>
                        <table class="info-table">
                            <thead>
                                <tr>
                                    <th>序号</th>
                                    <th>内容</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${data.map((item, index) => {
                                    const itemStr = String(item);
                                    const hasComparison = (itemStr.includes('图片:') && itemStr.includes('文字:')) ||
                                                         (itemStr.includes('截面图') && itemStr.includes('文字:')) ||
                                                         (itemStr.includes('图片:') && itemStr.includes('截面图'));
                                    const valueClass = hasComparison ? 'info-value info-value-compare' : 'info-value';

                                    return `
                                        <tr>
                                            <td class="info-label">${index + 1}</td>
                                            <td class="${valueClass}">${escapeHtml(itemStr)}</td>
                                        </tr>
                                    `;
                                }).join('')}
                            </tbody>
                        </table>
                    </div>
                `;
            }
        }
        // 处理对象类型数据
        else if (typeof data === 'object' && Object.keys(data).length > 0) {
            html += `
                <div class="info-section">
                    <h4>${section.icon} ${section.title}</h4>
                    <table class="info-table">
                        <thead>
                            <tr>
                                <th>项目</th>
                                <th>内容</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${Object.entries(data).map(([key, value]) => {
                                // 如果值是数组（表格数据），特殊处理
                                if (Array.isArray(value) && value.length > 0 && typeof value[0] === 'object') {
                                    // 这是一个表格数据，创建嵌套表格
                                    const tableHeaders = Object.keys(value[0]);
                                    const nestedTable = `
                                        <table class="nested-table">
                                            <thead>
                                                <tr>
                                                    ${tableHeaders.map(h => `<th>${escapeHtml(h)}</th>`).join('')}
                                                </tr>
                                            </thead>
                                            <tbody>
                                                ${value.map(row => `
                                                    <tr>
                                                        ${tableHeaders.map(h => {
                                                            const cellValue = String(row[h] || '-');
                                                            const hasComparison = (cellValue.includes('图片:') && cellValue.includes('文字:')) ||
                                                                                 (cellValue.includes('截面图') && cellValue.includes('文字:')) ||
                                                                                 (cellValue.includes('图片:') && cellValue.includes('截面图'));
                                                            const cellClass = hasComparison ? 'compare-cell' : '';
                                                            return `<td class="${cellClass}">${escapeHtml(cellValue)}</td>`;
                                                        }).join('')}
                                                    </tr>
                                                `).join('')}
                                            </tbody>
                                        </table>
                                    `;
                                    const keyWithTranslation = getKeyTranslation(key);
                                    return `
                                        <tr>
                                            <td class="info-label" colspan="2"><strong>${escapeHtml(keyWithTranslation)}</strong></td>
                                        </tr>
                                        <tr>
                                            <td colspan="2" style="padding: 0;">${nestedTable}</td>
                                        </tr>
                                    `;
                                }
                                // 普通值处理
                                else {
                                    let displayValue = typeof value === 'object'
                                        ? JSON.stringify(value, null, 2)
                                        : String(value);

                                    const hasComparison = (displayValue.includes('图片:') && displayValue.includes('文字:')) ||
                                                         (displayValue.includes('截面图') && displayValue.includes('文字:')) ||
                                                         (displayValue.includes('图片:') && displayValue.includes('截面图'));
                                    const valueClass = hasComparison ? 'info-value info-value-compare' : 'info-value';

                                    const keyWithTranslation = getKeyTranslation(key);

                                    return `
                                        <tr>
                                            <td class="info-label">${escapeHtml(keyWithTranslation)}</td>
                                            <td class="${valueClass}">${escapeHtml(displayValue)}</td>
                                        </tr>
                                    `;
                                }
                            }).join('')}
                        </tbody>
                    </table>
                </div>
            `;
        }
    });

    extractedInfo.innerHTML = html || '<p class="placeholder">未能提取到结构化信息</p>';
}

// Display errors
function displayErrors(errors) {
    if (!errors || errors.length === 0) {
        errorsList.innerHTML = '<p class="placeholder" style="color: #4caf50;">未发现明显错误</p>';
        return;
    }

    const html = errors.map(error => `
        <div class="error-item ${error.severity}">
            <div class="error-header">
                <span class="error-badge ${error.severity}">${getSeverityText(error.severity)}</span>
                <span class="error-type">${escapeHtml(error.type)}</span>
            </div>
            <div class="error-description">${escapeHtml(error.description)}</div>
            ${error.location ? `<div class="error-location">位置: ${escapeHtml(error.location)}</div>` : ''}
            ${error.suggestion ? `<div class="error-suggestion"><strong>建议:</strong> ${escapeHtml(error.suggestion)}</div>` : ''}
        </div>
    `).join('');

    errorsList.innerHTML = html;
}

// Reset application
function resetApp() {
    currentFile = null;
    extractedText = '';
    pdfDoc = null;
    currentPage = 1;
    totalPages = 0;
    currentScale = 1.5;
    fileInput.value = '';
    fileInfo.style.display = 'none';
    uploadArea.style.display = 'block';

    pdfViewer.innerHTML = '<p class="placeholder">上传PDF文件后，预览将显示在这里...</p>';
    extractedInfo.innerHTML = '<p class="placeholder">分析文档后，提取的关键信息将显示在这里...</p>';
    errorsList.innerHTML = '<p class="placeholder">点击"开始分析"按钮检测文档错误...</p>';

    analyzeBtn.disabled = true;
    prevPageBtn.disabled = true;
    nextPageBtn.disabled = true;
    zoomInBtn.disabled = true;
    zoomOutBtn.disabled = true;
    pageInfo.textContent = '-/-';
    zoomLevel.textContent = '100%';
}

// Helper functions
function getSeverityText(severity) {
    return severity === 'error' ? '错误' : severity === 'warning' ? '警告' : '提示';
}

function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

// 获取项目名的中英文翻译
function getKeyTranslation(key) {
    const translations = {
        // 产品信息
        '产品名称': 'Product Name 产品名称',
        '产品型号': 'Model 产品型号',
        '型号': 'Model 型号',
        '版本': 'Version 版本',
        '版本号': 'Version 版本号',
        '制造商': 'Manufacturer 制造商',
        '供应商': 'Supplier 供应商',
        '产品编号': 'Product No. 产品编号',

        // 结构尺寸
        '长度': 'Length 长度',
        '宽度': 'Width 宽度',
        '高度': 'Height 高度',
        '厚度': 'Thickness 厚度',
        '直径': 'Diameter 直径',
        '孔径': 'Hole Diameter 孔径',
        '间距': 'Spacing 间距',
        '外形尺寸': 'Dimensions 外形尺寸',
        '外径': 'Outer Diameter 外径',
        '内径': 'Inner Diameter 内径',
        '导体直径': 'Conductor Diameter 导体直径',
        '线径': 'Wire Diameter 线径',
        '绝缘厚度': 'Insulation Thickness 绝缘厚度',
        '护套厚度': 'Jacket Thickness 护套厚度',
        '芯线直径': 'Core Diameter 芯线直径',
        '节距': 'Pitch 节距',
        '绞距': 'Lay Length 绞距',

        // 物理特性
        '重量': 'Weight 重量',
        '密度': 'Density 密度',
        '硬度': 'Hardness 硬度',
        '工作温度': 'Operating Temperature 工作温度',
        '存储温度': 'Storage Temperature 存储温度',
        '耐温范围': 'Temperature Range 耐温范围',
        '防护等级': 'Protection Level 防护等级',
        '防水等级': 'Waterproof Level 防水等级',

        // 电气特性
        '额定电压': 'Rated Voltage 额定电压',
        '额定电流': 'Rated Current 额定电流',
        '工作电压': 'Operating Voltage 工作电压',
        '工作电流': 'Operating Current 工作电流',
        '功率': 'Power 功率',
        '电阻': 'Resistance 电阻',
        '阻抗': 'Impedance 阻抗',
        '频率': 'Frequency 频率',
        '容量': 'Capacity 容量',
        '衰减': 'Attenuation 衰减',
        '差分阻抗': 'Differential Impedance 差分阻抗',
        '共模阻抗': 'Common Mode Impedance 共模阻抗',
        '插入损耗': 'Insertion Loss 插入损耗',
        '回波损耗': 'Return Loss 回波损耗',

        // 印字信息
        '印字内容': 'Printing Content 印字内容',
        '印字位置': 'Printing Position 印字位置',
        '印字方式': 'Printing Method 印字方式',

        // 审批信息
        '审批人': 'Approver 审批人',
        '审核人': 'Reviewer 审核人',
        '审批日期': 'Approval Date 审批日期',
        '审核日期': 'Review Date 审核日期',
        '状态': 'Status 状态',

        // 其他
        '认证': 'Certification 认证',
        '寿命': 'Lifespan 寿命',
        '材料': 'Material 材料',
        '材质': 'Material 材质'
    };

    return translations[key] || key;
}

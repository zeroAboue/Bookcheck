// ==========================================
// 1. 配置与常量 (Configuration & Constants)
// ==========================================
// 设置 PDF.js Worker 地址 (必须与你的 PDF.js 版本匹配)
pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

const CONFIG = {
    // 关键修改：指向后端的文件上传接口 (server.js 中的 /analyze)
    API_URL: 'http://localhost:3001/analyze', 
    // 超时时间：10分钟 (本地大模型处理图片较慢，需留足时间)
    TIMEOUT: 600000, 
    DEFAULT_SCALE: 1.5,
    // 页面显示的章节配置
    SECTIONS: [
        { key: 'productInfo', title: 'PRODUCT INFO 产品信息', icon: '📦' },
        { key: 'structuralDimensions', title: 'DRAWING DIMENSIONS 结构图尺寸', icon: '📐' },
        { key: 'tableDimensions', title: 'TABLE DIMENSIONS 表格尺寸', icon: '📊' },
        { key: 'materials', title: 'MATERIALS 材料信息', icon: '🔧' },
        { key: 'physicalProperties', title: 'PHYSICAL PROPERTIES 物理特性', icon: '⚡' },
        { key: 'electricalProperties', title: 'ELECTRICAL PROPERTIES 电气特性', icon: '🔌' },
        { key: 'printingInfo', title: 'PRINTING INFO 印字信息', icon: '🖨️' },
        { key: 'versionHistory', title: 'VERSION HISTORY 版本变更信息', icon: '📝' },
        { key: 'approvalInfo', title: 'APPROVAL INFO 审批信息', icon: '✅' },
        { key: 'specifications', title: 'SPECIFICATIONS 技术规格', icon: '📏' },
        { key: 'standards', title: 'STANDARDS 执行标准', icon: '⚖️' }
    ]
};

// 中英文翻译字典
const TRANSLATIONS = {
    '产品名称': 'Product Name 产品名称',
    '产品型号': 'Model 产品型号',
    '型号': 'Model 型号',
    '版本': 'Version 版本',
    '制造商': 'Manufacturer 制造商',
    '长度': 'Length 长度',
    '宽度': 'Width 宽度',
    '高度': 'Height 高度',
    '厚度': 'Thickness 厚度',
    '直径': 'Diameter 直径',
    '外径': 'Outer Diameter 外径',
    '导体直径': 'Conductor Diameter 导体直径',
    '绝缘厚度': 'Insulation Thickness 绝缘厚度',
    '颜色': 'Color 颜色',
    '重量': 'Weight 重量',
    '工作温度': 'Operating Temp 工作温度',
    '额定电压': 'Rated Voltage 额定电压',
    '电阻': 'Resistance 电阻',
    '阻抗': 'Impedance 阻抗',
    '审批人': 'Approver 审批人',
    '日期': 'Date 日期',
    '状态': 'Status 状态'
    // ... 可根据需要自行添加更多 ...
};

// ==========================================
// 2. 状态管理 (State Management)
// ==========================================
const State = {
    file: null,          // 当前上传的文件对象
    pdfDoc: null,        // PDF.js 文档对象
    currentPage: 1,      // 当前查看页码
    totalPages: 0,       // 总页数
    scale: CONFIG.DEFAULT_SCALE
};

// ==========================================
// 3. 服务层 (Services)
// ==========================================

const PDFService = {
    // 加载 PDF 文件
    async load(file) {
        const buffer = await file.arrayBuffer();
        const doc = await pdfjsLib.getDocument({ data: buffer }).promise;
        return doc;
    },

    // 渲染指定页面到 Canvas
    async renderPage(doc, pageNum, scale, canvasId) {
        const page = await doc.getPage(pageNum);
        const viewport = page.getViewport({ scale });
        const canvas = document.getElementById(canvasId);
        const context = canvas.getContext('2d');
        
        canvas.height = viewport.height;
        canvas.width = viewport.width;
        
        // 清除旧画布
        context.clearRect(0, 0, canvas.width, canvas.height);
        
        await page.render({ canvasContext: context, viewport }).promise;
        return viewport;
    }
};

const APIService = {
    // 发送文件到后端进行多模态分析
    async analyzeFile(file, signal) {
        const formData = new FormData();
        // 注意：这里的 'file' 必须与 server.js 中 upload.single('file') 的名称一致
        formData.append('file', file);

        const response = await fetch(CONFIG.API_URL, {
            method: 'POST',
            body: formData, // 浏览器会自动设置 multipart/form-data
            signal
        });

        if (!response.ok) {
            const errText = await response.text();
            throw new Error(`HTTP ${response.status}: ${errText}`);
        }

        return await response.json();
    }
};

// ==========================================
// 4. UI 渲染与辅助 (UI Rendering & Helpers)
// ==========================================

const UI = {
    els: {
        uploadArea: document.getElementById('uploadArea'),
        fileInput: document.getElementById('fileInput'),
        fileInfo: document.getElementById('fileInfo'),
        pdfViewer: document.getElementById('pdfViewer'),
        pageInfo: document.getElementById('pageInfo'),
        zoomLevel: document.getElementById('zoomLevel'),
        extractedInfo: document.getElementById('extractedInfo'),
        errorsList: document.getElementById('errorsList'),
        loadingOverlay: document.getElementById('loadingOverlay'),
        btns: {
            remove: document.getElementById('removeFile'),
            prev: document.getElementById('prevPage'),
            next: document.getElementById('nextPage'),
            zoomIn: document.getElementById('zoomIn'),
            zoomOut: document.getElementById('zoomOut'),
            analyze: document.getElementById('analyzeBtn')
        }
    },

    // 更新文件信息显示
    updateFileInfo(file) {
        this.els.fileInfo.querySelector('.file-name-header').textContent = file.name;
        this.els.fileInfo.style.display = 'flex';
        this.els.uploadArea.style.display = 'none';
        this.els.btns.analyze.disabled = false;
        this.toggleControls(true);
    },

    // 重置界面
    reset() {
        this.els.fileInput.value = '';
        this.els.fileInfo.style.display = 'none';
        this.els.uploadArea.style.display = 'block';
        this.els.pdfViewer.innerHTML = '<p class="placeholder">上传PDF文件后，预览将显示在这里...</p>';
        this.els.extractedInfo.innerHTML = '<p class="placeholder">分析文档后，提取的关键信息将显示在这里...</p>';
        this.els.errorsList.innerHTML = '<p class="placeholder">点击"开始分析"按钮检测文档错误...</p>';
        this.toggleControls(false);
        DebugUI.clear();
    },

    // 切换按钮状态
    toggleControls(enable) {
        ['zoomIn', 'zoomOut', 'prev', 'next'].forEach(k => this.els.btns[k].disabled = !enable);
        this.els.btns.analyze.disabled = !enable;
        if (!enable) {
            this.els.pageInfo.textContent = '-/-';
            this.els.zoomLevel.textContent = '100%';
        }
    },

    // 核心表格渲染逻辑 (支持嵌套和样式)
    renderTable(data, headers = null, isNested = false) {
        if (!data || (Array.isArray(data) && data.length === 0)) return '';
        
        // 自动探测表头（如果是对象数组）
        if (!headers && Array.isArray(data) && typeof data[0] === 'object') {
            headers = Object.keys(data[0]);
        }

        const tableClass = isNested ? 'nested-table' : 'info-table';
        
        // 场景1：对象数组（标准表格）
        if (headers) {
            const ths = headers.map(h => `<th>${Helpers.escape(h)}</th>`).join('');
            const trs = data.map(row => `
                <tr>${headers.map(h => UI.renderCell(row[h])).join('')}</tr>
            `).join('');
            return `<table class="${tableClass}"><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table>`;
        }
        
        // 场景2：简单数组（序号+内容）
        if (Array.isArray(data)) {
            const trs = data.map((item, i) => `
                <tr><td class="info-label">${i + 1}</td>${UI.renderCell(item)}</tr>
            `).join('');
            return `<table class="${tableClass}"><thead><tr><th>序号</th><th>内容</th></tr></thead><tbody>${trs}</tbody></table>`;
        }

        // 场景3：键值对对象
        const trs = Object.entries(data).map(([k, v]) => {
            const translatedKey = TRANSLATIONS[k] || k;
            // 递归处理嵌套表格
            const content = (Array.isArray(v) && typeof v[0] === 'object') 
                ? UI.renderTable(v, null, true) // 递归渲染嵌套
                : UI.renderCell(v, true).replace(/^<td/, '<td'); // 获取单元格内容
            
            // 如果是嵌套表格，独占一行；否则并在同行
            if (content.includes('<table')) {
                return `<tr><td class="info-label" colspan="2"><strong>${Helpers.escape(translatedKey)}</strong></td></tr>
                        <tr><td colspan="2" style="padding:0">${content}</td></tr>`;
            }
            return `<tr><td class="info-label">${Helpers.escape(translatedKey)}</td>${content}</tr>`;
        }).join('');
        
        return `<table class="${tableClass}"><thead><tr><th>项目</th><th>内容</th></tr></thead><tbody>${trs}</tbody></table>`;
    },

    // 渲染单元格 (处理高亮对比逻辑)
    renderCell(value, returnTdTag = true) {
        const str = typeof value === 'object' ? JSON.stringify(value, null, 2) : String(value || '-');
        // 检测 AI 是否返回了对比信息 (例如 "图片:5mm, 文字:6mm")
        const hasCompare = (str.includes('图片:') && str.includes('文字:')) || 
                           (str.includes('图纸:') && str.includes('表格:'));
                           
        const className = hasCompare ? 'info-value info-value-compare' : 'info-value';
        const content = Helpers.escape(str);
        return returnTdTag ? `<td class="${className}">${content}</td>` : content;
    },

    // 显示最终结果
    displayResults(data) {
        // 1. 提取信息渲染
        let html = '';
        CONFIG.SECTIONS.forEach(sec => {
            const secData = data.extractedInfo[sec.key];
            if (secData) {
                html += `<div class="info-section"><h4>${sec.icon} ${sec.title}</h4>${this.renderTable(secData)}</div>`;
            }
        });
        this.els.extractedInfo.innerHTML = html || '<p class="placeholder">未能提取到结构化信息</p>';

        // 2. 错误信息渲染
        const errors = data.errors || [];
        if (errors.length === 0) {
            this.els.errorsList.innerHTML = '<p class="placeholder" style="color:#4caf50;">未发现明显错误</p>';
        } else {
            this.els.errorsList.innerHTML = errors.map(err => `
                <div class="error-item ${err.severity}">
                    <div class="error-header">
                        <span class="error-badge ${err.severity}">${err.severity === 'error' ? '错误' : '警告'}</span>
                        <span class="error-type">${Helpers.escape(err.type)}</span>
                    </div>
                    <div class="error-description">${Helpers.escape(err.description)}</div>
                    ${err.location ? `<div class="error-location">位置: ${Helpers.escape(err.location)}</div>` : ''}
                    ${err.suggestion ? `<div class="error-suggestion"><strong>建议:</strong> ${Helpers.escape(err.suggestion)}</div>` : ''}
                </div>
            `).join('');
        }
    }
};

const DebugUI = {
    els: {
        header: document.getElementById('debugHeader'),
        content: document.getElementById('debugContent'),
        request: document.getElementById('requestData'),
        response: document.getElementById('responseData'),
        parsed: document.getElementById('parsedData'),
        tabs: document.querySelectorAll('.debug-tab')
    },
    isOpen: false,

    init() {
        this.els.header.addEventListener('click', () => this.toggle());
        this.els.tabs.forEach(tab => tab.addEventListener('click', (e) => this.switchTab(e.target)));
        document.getElementById('clearDebug').addEventListener('click', () => this.clear());
        document.getElementById('copyDebug').addEventListener('click', () => this.copy());
    },

    toggle() {
        this.isOpen = !this.isOpen;
        this.els.content.style.display = this.isOpen ? 'block' : 'none';
        document.getElementById('toggleDebug').textContent = this.isOpen ? 'Hide' : 'Show';
    },

    switchTab(target) {
        this.els.tabs.forEach(t => t.classList.remove('active'));
        target.classList.add('active');
        document.querySelectorAll('.debug-tab-content').forEach(c => c.classList.remove('active'));
        document.getElementById(`debug${Helpers.capitalize(target.dataset.tab)}`).classList.add('active');
    },

    log(type, data) {
        const el = this.els[type];
        el.textContent = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
    },

    clear() {
        ['request', 'response', 'parsed'].forEach(k => this.els[k].textContent = 'Waiting...');
    },

    async copy() {
        const activeContent = document.querySelector('.debug-tab-content.active');
        if (activeContent) {
            try { await navigator.clipboard.writeText(activeContent.textContent); }
            catch (e) { console.error('Copy failed', e); }
        }
    }
};

const Helpers = {
    escape(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    },
    capitalize: s => s ? s.charAt(0).toUpperCase() + s.slice(1) : ''
};

// ==========================================
// 5. 应用主控制器 (App Controller)
// ==========================================

const App = {
    init() {
        this.initEventListeners();
        DebugUI.init();
    },

    initEventListeners() {
        // 文件上传事件
        UI.els.uploadArea.addEventListener('click', () => UI.els.fileInput.click());
        UI.els.uploadArea.addEventListener('dragover', e => { e.preventDefault(); UI.els.uploadArea.classList.add('dragover'); });
        UI.els.uploadArea.addEventListener('dragleave', () => UI.els.uploadArea.classList.remove('dragover'));
        UI.els.uploadArea.addEventListener('drop', e => {
            e.preventDefault();
            UI.els.uploadArea.classList.remove('dragover');
            this.handleFile(e.dataTransfer.files[0]);
        });
        UI.els.fileInput.addEventListener('change', e => this.handleFile(e.target.files[0]));
        UI.els.btns.remove.addEventListener('click', () => this.reset());

        // 导航与缩放
        UI.els.btns.prev.addEventListener('click', () => this.changePage(-1));
        UI.els.btns.next.addEventListener('click', () => this.changePage(1));
        UI.els.btns.zoomIn.addEventListener('click', () => this.zoom(0.25));
        UI.els.btns.zoomOut.addEventListener('click', () => this.zoom(-0.25));

        // 点击分析按钮
        UI.els.btns.analyze.addEventListener('click', () => this.analyze());
    },

    async handleFile(file) {
        if (!file || file.type !== 'application/pdf') return alert('请上传 PDF 文件');
        
        try {
            State.file = file;
            UI.updateFileInfo(file);
            
            // 仅用于前端预览，不再提取文字用于分析
            State.pdfDoc = await PDFService.load(file);
            State.totalPages = State.pdfDoc.numPages;
            State.currentPage = 1;
            
            this.renderCurrentPage();
        } catch (e) {
            console.error(e);
            alert('加载 PDF 失败: ' + e.message);
        }
    },

    async renderCurrentPage() {
        if (!State.pdfDoc) return;
        UI.els.pdfViewer.innerHTML = '<canvas id="pdfCanvas" class="active"></canvas>';
        await PDFService.renderPage(State.pdfDoc, State.currentPage, State.scale, 'pdfCanvas');

        UI.els.pageInfo.textContent = `${State.currentPage}/${State.totalPages}`;
        UI.els.btns.prev.disabled = State.currentPage <= 1;
        UI.els.btns.next.disabled = State.currentPage >= State.totalPages;
        // 确保滚动条归位
        UI.els.pdfViewer.scrollTop = 0;
    },

    changePage(delta) {
        const newPage = State.currentPage + delta;
        if (newPage >= 1 && newPage <= State.totalPages) {
            State.currentPage = newPage;
            this.renderCurrentPage();
        }
    },

    zoom(delta) {
        const newScale = State.scale + delta;
        if (newScale >= 0.5 && newScale <= 3.0) {
            State.scale = newScale;
            UI.els.zoomLevel.textContent = Math.round(State.scale * 100) + '%';
            this.renderCurrentPage();
        }
    },

    // 核心分析逻辑 (已修改为文件上传)
    async analyze() {
        if (!State.file) return alert('请先上传文件');
        
        UI.els.loadingOverlay.style.display = 'flex';
        DebugUI.clear();

        const controller = new AbortController();
        // 设置超时保护
        const timeoutId = setTimeout(() => controller.abort(), CONFIG.TIMEOUT);

        DebugUI.log('request', {
            endpoint: CONFIG.API_URL,
            filename: State.file.name,
            size: State.file.size,
            note: 'Sending file to Vision Model...'
        });
        DebugUI.log('response', '正在上传文件并等待 AI 视觉分析 (这可能需要几分钟)...');

        try {
            // 调用 API 服务上传文件
            const result = await APIService.analyzeFile(State.file, controller.signal);
            
            // 分析完成，记录日志
            DebugUI.log('response', '收到完整响应');
            DebugUI.log('parsed', result);

            if (result.success) {
                UI.displayResults(result.data);
            } else {
                alert('分析返回错误: ' + (result.error || '未知错误'));
            }
        } catch (e) {
            console.error(e);
            DebugUI.log('response', `\n[ERROR]: ${e.message}`);
            
            if (e.name === 'AbortError') {
                alert('分析超时！本地大模型处理图片较慢，或 PDF 页数过多。请尝试减少页数或耐心等待。');
            } else {
                alert('分析过程中出错: ' + e.message);
            }
        } finally {
            clearTimeout(timeoutId);
            UI.els.loadingOverlay.style.display = 'none';
        }
    },

    reset() {
        State.file = null;
        State.pdfDoc = null;
        State.currentPage = 1;
        State.scale = CONFIG.DEFAULT_SCALE;
        UI.reset();
    }
};

// 启动应用
document.addEventListener('DOMContentLoaded', () => App.init());
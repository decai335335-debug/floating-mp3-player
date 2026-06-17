/**
 * Floating MP3 Player Plugin for Obsidian
 * 点击MP3链接弹出浮动播放器，支持2.5倍速和自定义窗口大小
 */

const { Plugin, PluginSettingTab, Setting } = require('obsidian');

class FloatingMp3PlayerPlugin extends Plugin {
    constructor() {
        super(...arguments);
        this.playerWindow = null;
        this.currentAudio = null;
        this.speedDropdown = null;
    }

    async onload() {
        console.log('Loading Floating MP3 Player Plugin');
        
        // 加载设置
        await this.loadSettings();
        
        // 立即安装点击拦截
        this.installClickInterceptor();
        
        // 添加设置面板
        this.addSettingTab(new FloatingMp3PlayerSettingTab(this.app, this));
        
        // 添加CSS样式
        this.addStyles();
        
        console.log('Floating MP3 Player Plugin loaded successfully');
    }
    
    installClickInterceptor() {
        console.log('Floating MP3 Player - Installing click interceptor');
        
        // 使用事件委托，监听所有点击
        document.addEventListener('click', (evt) => {
            // 如果点击的是我们的播放器内部元素，不处理
            if (evt.target.closest('#floating-mp3-player-window') || 
                evt.target.closest('.speed-dropdown-menu')) {
                return;
            }
            
            console.log('Floating MP3 Player - Click detected');
            
            // 🛡️ 选区激活时跳过（避免拖选文字时误触发播放器）
            const sel = window.getSelection();
            if (sel && sel.toString().trim().length > 0) {
                console.log('Floating MP3 Player - Text selection active, skipping');
                return;
            }
            
            // 检查点击的元素或其父元素是否是链接
            let target = evt.target;
            let linkElement = null;
            let href = null;
            
            // 向上查找 10 层，寻找链接元素
            for (let i = 0; i < 10; i++) {
                if (!target) break;
                
                console.log('Floating MP3 Player - Checking level', i, ':', target.tagName, target.className);
                
                // 获取链接地址
                const dataHref = target.getAttribute?.('data-href');
                const attrHref = target.getAttribute?.('href');
                const textContent = target.textContent || '';
                
                // 检查是否是MP3链接 - 必须严格匹配.mp3文件
                const isMp3Link = 
                    (dataHref && this.isMp3File(dataHref)) ||
                    (attrHref && this.isMp3File(attrHref)) ||
                    (textContent && this.isMp3File(textContent));
                
                // 检查是否是链接元素且包含MP3
                if (target.tagName === 'A' || 
                    target.classList?.contains('internal-link') ||
                    target.classList?.contains('external-link')) {
                    
                    if (isMp3Link) {
                        linkElement = target;
                        href = dataHref || attrHref;
                        console.log('Floating MP3 Player - Found MP3 link element at level', i);
                        break;
                    } else {
                        // 是链接但不是MP3，停止查找，不拦截
                        console.log('Floating MP3 Player - Link found but not MP3, skipping');
                        return;
                    }
                }
                
                // 检查是否是包含 .mp3 文本的元素（Obsidian内部链接格式）
                // ⚠️ 必须在 isMp3Link 为 true 时才继续（isMp3Link 本身已要求 endsWith .mp3）
                if (isMp3Link && !target.tagName?.match(/^H[1-6]$/)) {
                    linkElement = target;
                    href = dataHref || attrHref || textContent;
                    console.log('Floating MP3 Player - Found MP3 text element at level', i);
                    break;
                }
                
                target = target.parentElement;
            }
            
            if (!linkElement || !href) {
                console.log('Floating MP3 Player - No MP3 link element found');
                return;
            }
            
            // 清理 href
            href = href.trim();
            
            // 提取 [[...]] 中的内容
            const match = href.match(/\[\[(.*?)\]\]/);
            if (match) {
                href = match[1];
            }
            
            console.log('Floating MP3 Player - MP3 href:', href);
            
            // 最终确认是MP3文件
            if (!this.isMp3File(href)) {
                console.log('Floating MP3 Player - Not an MP3 file, skipping:', href);
                return;
            }
            
            console.log('Floating MP3 Player - MP3 link detected, intercepting!');
            
            // 阻止所有默认行为
            evt.preventDefault();
            evt.stopPropagation();
            evt.stopImmediatePropagation();
            
            // 打开浮动播放器
            this.openFloatingPlayer(href, linkElement);
            
            return false;
        }, true); // capture phase - 确保最先执行
        
        console.log('Floating MP3 Player - Click interceptor installed');
    }

    /**
     * 检查字符串是否是MP3文件链接
     */
    isMp3File(str) {
        if (!str || typeof str !== 'string') return false;
        
        // 清理字符串
        const clean = str.trim().toLowerCase();
        
        // 检查是否是URL（http/https）
        if (clean.startsWith('http://') || clean.startsWith('https://')) {
            // 检查URL是否以.mp3结尾
            return clean.endsWith('.mp3') || clean.includes('.mp3?') || clean.includes('.mp3#');
        }
        
        // 检查是否是本地文件路径
        // 必须以 .mp3 结尾（排除 .mp4, .mp3player 等）
        const mp3Pattern = /\.mp3(?:[?#]|$)/i;
        return mp3Pattern.test(str) || /\.mp3$/i.test(str.trim());
    }

    async loadSettings() {
        this.settings = Object.assign({}, {
            defaultSpeed: 2.5,
            windowWidth: 320,
            windowHeight: 110,
            autoPlay: true,
            position: 'top-right'
        }, await this.loadData());
    }

    async saveSettings() {
        await this.saveData(this.settings);
    }

    formatTime(seconds) {
        if (isNaN(seconds)) return '0:00';
        const mins = Math.floor(seconds / 60);
        const secs = Math.floor(seconds % 60);
        return `${mins}:${secs.toString().padStart(2, '0')}`;
    }

    openFloatingPlayer(mp3Path, linkElement) {
        console.log('Floating MP3 Player - Opening player for:', mp3Path);
        
        // 如果已有播放器，先关闭
        if (this.playerWindow) {
            this.closePlayer();
        }

        // 解析MP3路径
        const resolvedPath = this.resolveMp3Path(mp3Path, linkElement);
        console.log('Floating MP3 Player - Resolved path:', resolvedPath);

        // 创建浮动窗口
        this.playerWindow = document.createElement('div');
        this.playerWindow.className = 'floating-mp3-player';
        this.playerWindow.id = 'floating-mp3-player-window';
        
        // 设置位置
        const posStyle = this.getPositionStyle();
        
        this.playerWindow.style.cssText = `
            position: fixed;
            ${posStyle}
            width: ${this.settings.windowWidth}px;
            height: ${this.settings.windowHeight}px;
            min-width: 300px;
            max-width: 400px;
            background: var(--background-primary);
            border: 1px solid var(--interactive-accent);
            border-radius: 10px;
            padding: 8px 12px;
            z-index: 99999;
            box-shadow: 0 4px 20px rgba(0,0,0,0.25);
            display: flex;
            flex-direction: column;
            gap: 6px;
            font-family: var(--font-interface);
            overflow: visible;
        `;

        // 创建标题栏（可拖拽）
        const header = document.createElement('div');
        header.className = 'floating-mp3-header';
        header.style.cssText = 'display:flex;justify-content:space-between;align-items:center;cursor:move;user-select:none;';
        header.innerHTML = `
            <span style="font-weight:600;font-size:12px;color:var(--text-normal);">🎙️ 配套播客</span>
            <button class="floating-mp3-close" style="background:none;border:none;cursor:pointer;font-size:14px;padding:0 4px;color:var(--text-muted);line-height:1;">✕</button>
        `;
        
        // 关闭按钮事件
        header.querySelector('.floating-mp3-close').onclick = () => this.closePlayer();

        // ========== 第一行：时间显示和进度条 ==========
        const timeRow = document.createElement('div');
        timeRow.style.cssText = 'display:flex;flex-direction:column;gap:4px;';

        // 时间显示
        const timeDisplay = document.createElement('div');
        timeDisplay.style.cssText = 'display:flex;justify-content:space-between;align-items:center;font-size:11px;color:var(--text-muted);';
        timeDisplay.innerHTML = `
            <span class="current-time">0:00</span>
            <span class="total-time">0:00</span>
        `;

        // 进度条容器
        const progressContainer = document.createElement('div');
        progressContainer.style.cssText = `
            width: 100%;
            height: 6px;
            background: var(--background-modifier-border);
            border-radius: 3px;
            cursor: pointer;
            position: relative;
            overflow: hidden;
        `;

        // 进度条填充
        const progressFill = document.createElement('div');
        progressFill.style.cssText = `
            height: 100%;
            width: 0%;
            background: linear-gradient(90deg, #667eea 0%, #764ba2 100%);
            border-radius: 3px;
            transition: width 0.1s linear;
            pointer-events: none;
        `;
        progressContainer.appendChild(progressFill);

        // 进度条点击事件
        progressContainer.addEventListener('mousedown', (e) => {
            e.preventDefault();
            e.stopPropagation();
            
            const rect = progressContainer.getBoundingClientRect();
            const clickX = e.clientX - rect.left;
            const percentage = Math.max(0, Math.min(1, clickX / rect.width));
            
            if (this.currentAudio && this.currentAudio.duration) {
                this.currentAudio.currentTime = percentage * this.currentAudio.duration;
            }
        });

        timeRow.appendChild(timeDisplay);
        timeRow.appendChild(progressContainer);

        // ========== 第二行：控制按钮 ==========
        const controlsRow = document.createElement('div');
        controlsRow.style.cssText = 'display:flex;align-items:center;gap:8px;';

        // 播放/暂停按钮
        const playBtn = document.createElement('button');
        playBtn.innerHTML = '▶';
        playBtn.style.cssText = `
            width: 28px;
            height: 28px;
            border-radius: 50%;
            border: none;
            background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
            color: white;
            cursor: pointer;
            font-size: 12px;
            display: flex;
            align-items: center;
            justify-content: center;
            flex-shrink: 0;
            user-select: none;
        `;

        // 后退30秒按钮
        const rewindBtn = document.createElement('button');
        rewindBtn.innerHTML = '⏪';
        rewindBtn.title = '后退30秒';
        rewindBtn.style.cssText = `
            padding: 4px 6px;
            border-radius: 4px;
            border: 1px solid var(--background-modifier-border);
            background: var(--background-secondary);
            color: var(--text-normal);
            cursor: pointer;
            font-size: 11px;
            height: 26px;
            line-height: 1;
            flex-shrink: 0;
            user-select: none;
        `;

        // 快进30秒按钮
        const forwardBtn = document.createElement('button');
        forwardBtn.innerHTML = '⏩';
        forwardBtn.title = '快进30秒';
        forwardBtn.style.cssText = `
            padding: 4px 6px;
            border-radius: 4px;
            border: 1px solid var(--background-modifier-border);
            background: var(--background-secondary);
            color: var(--text-normal);
            cursor: pointer;
            font-size: 11px;
            height: 26px;
            line-height: 1;
            flex-shrink: 0;
            user-select: none;
        `;

        // 速度控制按钮
        const speedBtn = document.createElement('button');
        speedBtn.textContent = `${this.settings.defaultSpeed}x`;
        speedBtn.className = 'speed-btn';
        speedBtn.style.cssText = `
            padding: 4px 8px;
            border-radius: 4px;
            border: 1px solid #9b59b6;
            background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
            color: white;
            cursor: pointer;
            font-size: 11px;
            min-width: 44px;
            height: 26px;
            line-height: 1;
            flex-shrink: 0;
            font-weight: 600;
            user-select: none;
            margin-left: auto;
        `;

        controlsRow.appendChild(playBtn);
        controlsRow.appendChild(rewindBtn);
        controlsRow.appendChild(forwardBtn);
        controlsRow.appendChild(speedBtn);

        // ========== 创建音频元素（隐藏） ==========
        const audio = document.createElement('audio');
        audio.src = resolvedPath;
        audio.style.display = 'none';
        this.currentAudio = audio;
        
        // 设置默认速度
        audio.playbackRate = this.settings.defaultSpeed;
        
        // 自动播放
        if (this.settings.autoPlay) {
            audio.autoplay = true;
            playBtn.innerHTML = '⏸';
        }

        // ========== 音频事件处理 ==========
        
        // 播放/暂停按钮事件
        playBtn.addEventListener('mousedown', (e) => {
            e.preventDefault();
            e.stopPropagation();
            
            if (audio.paused) {
                audio.play();
                playBtn.innerHTML = '⏸';
            } else {
                audio.pause();
                playBtn.innerHTML = '▶';
            }
        });

        // 后退30秒
        rewindBtn.addEventListener('mousedown', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const newTime = Math.max(0, audio.currentTime - 30);
            audio.currentTime = newTime;
        });

        // 快进30秒
        forwardBtn.addEventListener('mousedown', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const newTime = Math.min(audio.duration || Infinity, audio.currentTime + 30);
            audio.currentTime = newTime;
        });

        // 速度选择下拉菜单
        const speedOptions = [1.0, 1.5, 2.0, 2.5, 3.0];
        let currentSpeed = this.settings.defaultSpeed;

        speedBtn.addEventListener('mousedown', (e) => {
            e.preventDefault();
            e.stopPropagation();
            
            // 如果下拉菜单已存在，关闭它
            if (this.speedDropdown) {
                this.speedDropdown.remove();
                this.speedDropdown = null;
                return;
            }
            
            // 创建下拉菜单
            this.speedDropdown = document.createElement('div');
            this.speedDropdown.className = 'speed-dropdown-menu';
            this.speedDropdown.style.cssText = `
                position: fixed;
                z-index: 100000;
                background: var(--background-primary);
                border: 1px solid var(--interactive-accent);
                border-radius: 6px;
                padding: 4px;
                box-shadow: 0 4px 12px rgba(0,0,0,0.3);
                display: flex;
                flex-direction: column;
                gap: 2px;
                min-width: 60px;
            `;
            
            // 计算下拉菜单位置
            const btnRect = speedBtn.getBoundingClientRect();
            this.speedDropdown.style.top = (btnRect.bottom + 2) + 'px';
            this.speedDropdown.style.left = btnRect.left + 'px';
            
            speedOptions.forEach(speed => {
                const option = document.createElement('button');
                option.textContent = `${speed}x`;
                option.style.cssText = `
                    padding: 6px 10px;
                    border: none;
                    border-radius: 4px;
                    background: ${speed === currentSpeed ? 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)' : 'transparent'};
                    color: ${speed === currentSpeed ? 'white' : 'var(--text-normal)'};
                    cursor: pointer;
                    font-size: 12px;
                    text-align: center;
                    font-weight: ${speed === currentSpeed ? '600' : '400'};
                    transition: all 0.2s;
                    user-select: none;
                `;
                option.onmouseover = () => {
                    if (speed !== currentSpeed) {
                        option.style.background = 'var(--background-modifier-hover)';
                    }
                };
                option.onmouseout = () => {
                    if (speed !== currentSpeed) {
                        option.style.background = 'transparent';
                    }
                };
                option.addEventListener('mousedown', (ev) => {
                    ev.preventDefault();
                    ev.stopPropagation();
                    currentSpeed = speed;
                    audio.playbackRate = speed;
                    speedBtn.textContent = `${speed}x`;
                    if (this.speedDropdown) {
                        this.speedDropdown.remove();
                        this.speedDropdown = null;
                    }
                });
                this.speedDropdown.appendChild(option);
            });
            
            document.body.appendChild(this.speedDropdown);
            
            // 点击其他地方关闭下拉菜单
            const closeDropdown = (ev) => {
                if (this.speedDropdown && !this.speedDropdown.contains(ev.target) && ev.target !== speedBtn) {
                    this.speedDropdown.remove();
                    this.speedDropdown = null;
                    document.removeEventListener('mousedown', closeDropdown);
                }
            };
            setTimeout(() => {
                document.addEventListener('mousedown', closeDropdown);
            }, 50);
        });

        // 更新时间显示和进度条
        audio.addEventListener('timeupdate', () => {
            const current = audio.currentTime;
            const duration = audio.duration || 0;
            const percentage = duration > 0 ? (current / duration) * 100 : 0;
            
            timeDisplay.querySelector('.current-time').textContent = this.formatTime(current);
            timeDisplay.querySelector('.total-time').textContent = this.formatTime(duration);
            progressFill.style.width = percentage + '%';
        });

        // 音频加载完成
        audio.addEventListener('loadedmetadata', () => {
            audio.playbackRate = currentSpeed;
            timeDisplay.querySelector('.total-time').textContent = this.formatTime(audio.duration);
        });

        // 音频结束
        audio.addEventListener('ended', () => {
            playBtn.innerHTML = '▶';
            setTimeout(() => this.closePlayer(), 3000);
        });

        // 音频错误处理
        audio.addEventListener('error', (e) => {
            console.error('Floating MP3 Player - Audio error:', e);
            timeDisplay.querySelector('.current-time').textContent = '加载失败';
        });

        // ========== 组装窗口 ==========
        this.playerWindow.appendChild(header);
        this.playerWindow.appendChild(timeRow);
        this.playerWindow.appendChild(controlsRow);
        this.playerWindow.appendChild(audio);

        // 添加到文档
        document.body.appendChild(this.playerWindow);
        console.log('Floating MP3 Player - Player added to DOM');

        // 使窗口可拖拽
        this.makeDraggable(this.playerWindow, header);
    }

    resolveMp3Path(href, linkElement) {
        console.log('Floating MP3 Player - Resolving path:', href);
        
        // 如果是绝对路径，直接使用
        if (href.startsWith('http') || href.startsWith('file://')) {
            return href;
        }
        
        // 处理 Obsidian 内部链接格式 [[...]]
        let cleanHref = href.replace(/^\[\[/, '').replace(/\]\]$/, '');
        
        // 处理中文引号（Unicode U+201C 和 U+201D）
        // Obsidian 内部链接中的引号可能与文件名中的引号不同
        // 将中文引号统一替换为 ASCII 引号以便匹配
        let normalizedHref = cleanHref;
        
        // 方法1: 使用 Unicode 转义序列
        normalizedHref = normalizedHref
            .replace(/\u201C/g, '"')  // 左双引号 "
            .replace(/\u201D/g, '"')  // 右双引号 "
            .replace(/\u2018/g, "'")  // 左单引号 '
            .replace(/\u2019/g, "'")  // 右单引号 '
            .replace(/\u201A/g, ",")  // 下标逗号
            .replace(/\u201E/g, '"')  // 下标双引号
            .replace(/\u201F/g, '"'); // 上标双引号
        
        // 方法2: 直接替换 UTF-8 编码的字符（备用）
        try {
            // 创建中文引号的正则表达式
            const leftQuote = String.fromCharCode(0x201C);  // "
            const rightQuote = String.fromCharCode(0x201D); // "
            normalizedHref = normalizedHref
                .replace(new RegExp(leftQuote, 'g'), '"')
                .replace(new RegExp(rightQuote, 'g'), '"');
        } catch (e) {
            console.log('Floating MP3 Player - Quote replacement error:', e);
        }
        
        if (normalizedHref !== cleanHref) {
            console.log('Floating MP3 Player - Normalized quotes:', normalizedHref);
            cleanHref = normalizedHref;
        }
        
        console.log('Floating MP3 Player - Cleaned href:', cleanHref);
        
        // 获取 vault 路径
        const vaultPath = this.app.vault.adapter.getBasePath();
        const path = require('path');
        const fs = require('fs');
        
        // 尝试多种可能的路径
        const possiblePaths = [];
        
        // 1. 直接作为 vault 内路径
        possiblePaths.push(path.join(vaultPath, cleanHref));
        
        // 2. 在附件/音频文件夹中查找
        possiblePaths.push(path.join(vaultPath, '附件', '音频', cleanHref));
        possiblePaths.push(path.join(vaultPath, '附件', '音频', '项目管理', cleanHref));
        possiblePaths.push(path.join(vaultPath, '附件', '音频', '任务管理', cleanHref));
        possiblePaths.push(path.join(vaultPath, '附件', '音频', 'AIMA', cleanHref));
        
        // 3. 如果包含相对路径，解析相对路径
        if (cleanHref.startsWith('./') || cleanHref.startsWith('../')) {
            const activeFile = this.app.workspace.getActiveFile();
            if (activeFile) {
                const basePath = activeFile.parent.path;
                possiblePaths.push(path.resolve(vaultPath, basePath, cleanHref));
            }
        }
        
        // 辅助函数：标准化引号用于比较
        const normalizeQuotes = (str) => {
            let result = str
                .replace(/\u201C/g, '"')
                .replace(/\u201D/g, '"')
                .replace(/\u2018/g, "'")
                .replace(/\u2019/g, "'")
                .replace(/\u201A/g, ",")
                .replace(/\u201E/g, '"')
                .replace(/\u201F/g, '"');
            
            // 也使用 String.fromCharCode 方法（备用）
            try {
                const leftQuote = String.fromCharCode(0x201C);
                const rightQuote = String.fromCharCode(0x201D);
                result = result
                    .replace(new RegExp(leftQuote, 'g'), '"')
                    .replace(new RegExp(rightQuote, 'g'), '"');
            } catch (e) {}
            
            return result;
        };
        
        // 4. 尝试在 vault 中搜索文件（遍历所有子目录）
        const searchInDirectory = (dir, filename) => {
            try {
                const items = fs.readdirSync(dir);
                for (const item of items) {
                    const fullPath = path.join(dir, item);
                    const stat = fs.statSync(fullPath);
                    if (stat.isDirectory()) {
                        const found = searchInDirectory(fullPath, filename);
                        if (found) return found;
                    } else if (item === filename || normalizeQuotes(item) === normalizeQuotes(filename)) {
                        return fullPath;
                    }
                }
            } catch (e) {
                // 忽略错误
            }
            return null;
        };
        
        // 先尝试直接路径
        for (const testPath of possiblePaths) {
            console.log('Floating MP3 Player - Checking path:', testPath);
            if (fs.existsSync(testPath)) {
                console.log('Floating MP3 Player - Found at:', testPath);
                // 使用 Obsidian 的 getResourcePath 获取正确的资源路径
                const relativePath = path.relative(vaultPath, testPath).replace(/\\/g, '/');
                console.log('Floating MP3 Player - Relative path:', relativePath);
                
                // 尝试使用 Obsidian 的资源路径
                try {
                    const file = this.app.vault.getAbstractFileByPath(relativePath);
                    if (file) {
                        const resourcePath = this.app.vault.getResourcePath(file);
                        console.log('Floating MP3 Player - Obsidian resource path:', resourcePath);
                        return resourcePath;
                    }
                } catch (e) {
                    console.log('Floating MP3 Player - Failed to get Obsidian path:', e);
                }
                
                // 如果 Obsidian 路径获取失败，使用 app:// 协议
                const appPath = 'app://local/' + testPath.replace(/\\/g, '/');
                console.log('Floating MP3 Player - Using app path:', appPath);
                return appPath;
            }
        }
        
        // 如果都没找到，尝试在 vault 中搜索
        console.log('Floating MP3 Player - Searching in vault...');
        const foundPath = searchInDirectory(vaultPath, cleanHref);
        if (foundPath) {
            console.log('Floating MP3 Player - Found by search:', foundPath);
            const relativePath = path.relative(vaultPath, foundPath).replace(/\\/g, '/');
            
            try {
                const file = this.app.vault.getAbstractFileByPath(relativePath);
                if (file) {
                    const resourcePath = this.app.vault.getResourcePath(file);
                    console.log('Floating MP3 Player - Obsidian resource path:', resourcePath);
                    return resourcePath;
                }
            } catch (e) {
                console.log('Floating MP3 Player - Failed to get Obsidian path:', e);
            }
            
            return 'app://local/' + foundPath.replace(/\\/g, '/');
        }
        
        // 最后尝试使用 Obsidian 的资源路径
        const file = this.app.vault.getAbstractFileByPath(cleanHref);
        if (file) {
            const resourcePath = this.app.vault.getResourcePath(file);
            console.log('Floating MP3 Player - Resource path:', resourcePath);
            return resourcePath;
        }
        
        // 如果都没找到，返回原始路径
        console.log('Floating MP3 Player - Using original path:', href);
        return href;
    }

    getPositionStyle() {
        switch(this.settings.position) {
            case 'top-right':
                return 'top:45px;right:20px;left:auto;transform:none;';
            case 'top-left':
                return 'top:45px;left:20px;right:auto;transform:none;';
            case 'top-center':
                return 'top:45px;left:50%;transform:translateX(-50%);';
            default:
                return 'top:45px;right:20px;left:auto;transform:none;';
        }
    }

    closePlayer() {
        if (this.speedDropdown) {
            this.speedDropdown.remove();
            this.speedDropdown = null;
        }
        if (this.playerWindow) {
            this.playerWindow.remove();
            this.playerWindow = null;
        }
        this.currentAudio = null;
        console.log('Floating MP3 Player - Player closed');
    }

    makeDraggable(element, handle) {
        let isDragging = false;
        let startX, startY, initialX, initialY;

        handle.addEventListener('mousedown', (e) => {
            isDragging = true;
            startX = e.clientX;
            startY = e.clientY;
            initialX = element.offsetLeft;
            initialY = element.offsetTop;
            element.style.transform = 'none';
            element.style.cursor = 'grabbing';
        });

        document.addEventListener('mousemove', (e) => {
            if (!isDragging) return;
            const dx = e.clientX - startX;
            const dy = e.clientY - startY;
            element.style.left = `${initialX + dx}px`;
            element.style.top = `${initialY + dy}px`;
            element.style.right = 'auto';
        });

        document.addEventListener('mouseup', () => {
            isDragging = false;
            element.style.cursor = 'default';
        });
    }

    addStyles() {
        const style = document.createElement('style');
        style.id = 'floating-mp3-player-styles';
        style.textContent = `
            .floating-mp3-player {
                animation: mp3FadeIn 0.3s ease-out;
            }
            
            @keyframes mp3FadeIn {
                from {
                    opacity: 0;
                    transform: translateY(-20px);
                }
                to {
                    opacity: 1;
                    transform: translateY(0);
                }
            }
            
            .speed-btn:hover {
                opacity: 0.9;
                transform: scale(1.05);
            }
            
            .speed-btn:active {
                transform: scale(0.95);
            }
            
            .theme-dark .floating-mp3-player {
                box-shadow: 0 4px 20px rgba(0,0,0,0.4);
            }
        `;
        document.head.appendChild(style);
    }

    onunload() {
        console.log('Unloading Floating MP3 Player Plugin');
        this.closePlayer();
        // 移除样式
        const style = document.getElementById('floating-mp3-player-styles');
        if (style) style.remove();
    }
}

// 设置面板
class FloatingMp3PlayerSettingTab extends PluginSettingTab {
    constructor(app, plugin) {
        super(app, plugin);
        this.plugin = plugin;
    }

    display() {
        const { containerEl } = this;
        containerEl.empty();
        
        containerEl.createEl('h2', { text: 'Floating MP3 Player 设置' });
        
        // 默认速度
        new Setting(containerEl)
            .setName('默认播放速度')
            .setDesc('点击MP3链接时的默认播放速度')
            .addSlider(slider => slider
                .setLimits(0.5, 3.0, 0.1)
                .setValue(this.plugin.settings.defaultSpeed)
                .setDynamicTooltip()
                .onChange(async (value) => {
                    this.plugin.settings.defaultSpeed = value;
                    await this.plugin.saveSettings();
                }));
        
        // 窗口宽度
        new Setting(containerEl)
            .setName('窗口宽度')
            .setDesc('浮动播放器的宽度（像素），建议300-400')
            .addSlider(slider => slider
                .setLimits(300, 500, 10)
                .setValue(this.plugin.settings.windowWidth)
                .setDynamicTooltip()
                .onChange(async (value) => {
                    this.plugin.settings.windowWidth = value;
                    await this.plugin.saveSettings();
                }));
        
        // 窗口高度
        new Setting(containerEl)
            .setName('窗口高度')
            .setDesc('浮动播放器的高度（像素），建议100-140')
            .addSlider(slider => slider
                .setLimits(100, 150, 5)
                .setValue(this.plugin.settings.windowHeight)
                .setDynamicTooltip()
                .onChange(async (value) => {
                    this.plugin.settings.windowHeight = value;
                    await this.plugin.saveSettings();
                }));
        
        // 自动播放
        new Setting(containerEl)
            .setName('自动播放')
            .setDesc('打开播放器时自动开始播放')
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.autoPlay)
                .onChange(async (value) => {
                    this.plugin.settings.autoPlay = value;
                    await this.plugin.saveSettings();
                }));
                
        // 位置
        new Setting(containerEl)
            .setName('窗口位置')
            .setDesc('浮动播放器显示的位置')
            .addDropdown(dropdown => dropdown
                .addOption('top-right', '右上角')
                .addOption('top-left', '左上角')
                .addOption('top-center', '顶部居中')
                .setValue(this.plugin.settings.position)
                .onChange(async (value) => {
                    this.plugin.settings.position = value;
                    await this.plugin.saveSettings();
                }));
    }
}

module.exports = FloatingMp3PlayerPlugin;

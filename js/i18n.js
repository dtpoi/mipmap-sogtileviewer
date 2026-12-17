const STORAGE_KEY = 'mipmap_sog_lang';

const MESSAGES = {
  zh: {
    pageTitle: 'MipMap 3DGS SOG Tile 实时预览',
    metaDesc: '打开本地 MipMap result 或 model-gs-sog-tile 目录，实时查看分块重建进度并预览 3DGS SOG 模型。',
    pickFolderBtn: '选择本地目录',
    pickFolderTitle: '选择本地 MipMap 工程目录',
    noLocalDir: '未选择本地工程目录',
    dirPlaceholder: 'model-gs-sog-tile 目录路径',
    switchDirBtn: '切换目录',
    coordTitle: '坐标系朝向',
    coordZup: 'Z-Up (-90° X)',
    coordYup: 'Y-Up (原始)',
    coordZupFlip: 'Z-Up (+90° X)',
    coordFlip180: '倒置校正 (180° X)',
    fitBtn: '显示全部 (F)',
    fitTitle: '快捷键 F',
    boundsBtn: '分块线框',
    boundsTitle: '显示所有分块的 3D 线框范围',
    panelBtn: '侧面信息栏',
    langBtnTitle: '切换中英文 / Switch Language',
    welcomeTitle: 'MipMap 3DGS SOG Tile 实时预览',
    welcomeDesc: '打开本地 <code>result</code> 目录或 <code>model-gs-sog-tile</code> 目录，读取重建进度并预览 3DGS SOG 模型。',
    welcomeExamples: '<strong>路径示例</strong><br>D:\\mipmap-desktop\\&lt;id&gt;\\&lt;project&gt;\\result<br>D:\\mipmap-desktop\\&lt;id&gt;\\&lt;project&gt;\\result\\3D\\model-gs-sog-tile',
    welcomePickBtn: '选择本地 MipMap 目录',
    welcomeNote: '通过浏览器 File System Access API 本地读取，支持桌面版 Chrome / Edge。',
    welcomeUnsupported: '当前浏览器不支持 File System Access API，请改用桌面版 Chrome 或 Edge。',
    engineLoading: '正在加载 PlayCanvas 3DGS 引擎...',
    engineLoadingHost: '正在加载 PlayCanvas 引擎 ({host})...',
    engineLoadFail: 'PlayCanvas 引擎加载失败（请检查网络连接 CDN）: {err}',
    resizerTitle: '拖拽调整宽度（双击恢复默认）',
    progressTitle: '重建 & SOG 导出进度',
    statReady: 'SOG 已就绪',
    statSize: '已输出体积',
    statSplats: '高斯点数(LOD0)',
    minimapTitle: 'Tile 空间分布 (点击飞向)',
    legendLoaded: '已加载',
    legendReady: '已就绪',
    legendExporting: '写入中',
    legendPending: '待生成',
    settingsTitle: '预览设置',
    autoloadLabel: '自动加载新完成的 Tile',
    loadAllBtn: '全部加载',
    hidpiLabel: '超清分辨率 (HiDPI)',
    forceLod0Label: '强制原始点 (LOD0)',
    skyLabel: '天空 (sky.ply)',
    toastSkyLoaded: '已自动加载天空 sky.ply',
    splatBudgetLabel: '渲染点数预算:',
    budgetUnlimited: '无限制',
    lodBaseDist: 'LOD 基础距离:',
    lodMult: 'LOD 倍率:',
    moveSpeed: '移动速度:',
    tileListTitle: 'Tile 列表',
    loadedCount: '已加载 {n}',
    filterAll: '全部',
    filterReady: '已就绪',
    filterExporting: '写入中',
    filterPending: '待生成',
    hudFps: 'FPS:',
    hudLoaded: '已加载 Tile:',
    hudControls: '<strong>左键</strong>旋转 · <strong>右键</strong>平移 · <strong>双击</strong>设中心 · <strong>滚轮</strong>缩放 · <strong>WASD/QE</strong>移动 · <strong>Shift</strong>加速 · <strong>F</strong>显示全部',
    statusLoaded: '已加载',
    statusReady: '已就绪',
    statusExporting: '写入中 {done}/{total}',
    statusPending: '待生成',
    tileSubReady: 'LOD {lod} · {size} · {splats} 点',
    tileSubExporting: '正在写入 SOG ({done}/{total}) · {size}',
    tileSubPlyDone: 'PLY 已完成，等待导出 SOG',
    tileSubPending: '等待重建...',
    btnLoad: '加载',
    btnLoading: '加载中',
    btnUnload: '卸载',
    btnFocus: '飞向',
    toastPickMiss: '未点中可见高斯点',
    toastLoadFail: '加载 {name} 失败: {err}',
    toastAutoLoad: '{name} 已生成完成，自动加载中...',
    toastSwitchedDir: '已切换监控目录',
    toastDirMissing: '目录不存在，等待生成中...',
    toastOpenedLocal: '已打开本地目录: {name}',
    toastNoFsApi: '当前浏览器不支持目录选择，请改用桌面版 Chrome 或 Edge。',
    toastOpenFail: '打开目录失败: {err}',
    swUnsupported: '当前浏览器不支持 Service Worker（请使用 HTTPS 或 localhost 访问）',
    atPromptTitle: '未检测到 SOG 分块',
    atPromptDesc: '当前目录没有 SOG Tile，检测到点云与空三数据，是否加载预览？',
    atPromptConfirm: '加载点云 + 空三',
    atPromptCancel: '暂不加载',
    atPointsLabel: '空三点云',
    atCamerasLabel: '空三相机',
    atLoadBtn: '加载空三',
    atPointSizeLabel: '点云大小:',
    atCamSizeLabel: '相机大小:',
    atLoading: '正在读取空三与点云 ({pct}%)...',
    atLoadedToast: '已加载点云 {points} 点，空三相机 {cameras} 个',
    atLoadFail: '读取空三与点云失败: {err}',
  },
  en: {
    pageTitle: 'MipMap 3DGS SOG Tile Live Viewer',
    metaDesc: 'Open a local MipMap result or model-gs-sog-tile folder to monitor tile progress and preview 3DGS SOG LOD models.',
    pickFolderBtn: 'Open Folder',
    pickFolderTitle: 'Select local MipMap project folder',
    noLocalDir: 'No local project folder selected',
    dirPlaceholder: 'Path to model-gs-sog-tile directory',
    switchDirBtn: 'Switch Dir',
    coordTitle: 'Coordinate Orientation',
    coordZup: 'Z-Up (-90° X)',
    coordYup: 'Y-Up (Raw)',
    coordZupFlip: 'Z-Up (+90° X)',
    coordFlip180: 'Flip 180° X',
    fitBtn: 'Show All (F)',
    fitTitle: 'Shortcut: F',
    boundsBtn: 'Tile Bounds',
    boundsTitle: 'Toggle 3D bounding boxes for all tiles',
    panelBtn: 'Sidebar',
    langBtnTitle: 'Switch Language / 切换中英文',
    welcomeTitle: 'MipMap 3DGS SOG Tile Live Viewer',
    welcomeDesc: 'Open a local <code>result</code> or <code>model-gs-sog-tile</code> folder to view reconstruction progress and 3DGS SOG tiles.',
    welcomeExamples: '<strong>Path examples</strong><br>D:\\mipmap-desktop\\&lt;id&gt;\\&lt;project&gt;\\result<br>D:\\mipmap-desktop\\&lt;id&gt;\\&lt;project&gt;\\result\\3D\\model-gs-sog-tile',
    welcomePickBtn: 'Select Local MipMap Folder',
    welcomeNote: 'Reads files locally via the File System Access API. Requires desktop Chrome or Edge.',
    welcomeUnsupported: 'File System Access API is unavailable in this browser. Use desktop Chrome or Edge.',
    engineLoading: 'Loading PlayCanvas 3DGS Engine...',
    engineLoadingHost: 'Loading PlayCanvas Engine ({host})...',
    engineLoadFail: 'Failed to load PlayCanvas Engine (check CDN access): {err}',
    resizerTitle: 'Drag to resize (double-click to reset)',
    progressTitle: 'Reconstruction & SOG Progress',
    statReady: 'SOG Ready',
    statSize: 'Output Size',
    statSplats: 'Splats (LOD0)',
    minimapTitle: 'Tile Footprint (Click to Focus)',
    legendLoaded: 'Loaded',
    legendReady: 'Ready',
    legendExporting: 'Writing',
    legendPending: 'Pending',
    settingsTitle: 'Viewer Settings',
    autoloadLabel: 'Auto-load newly finished tiles',
    loadAllBtn: 'Load All',
    hidpiLabel: 'HiDPI Sharpness',
    forceLod0Label: 'Force Raw (LOD0)',
    skyLabel: 'Sky (sky.ply)',
    toastSkyLoaded: 'Auto-loaded sky.ply',
    splatBudgetLabel: 'Splat Budget:',
    budgetUnlimited: 'Unlimited',
    lodBaseDist: 'LOD Base Distance:',
    lodMult: 'LOD Multiplier:',
    moveSpeed: 'Move Speed:',
    tileListTitle: 'Tiles',
    loadedCount: 'Loaded {n}',
    filterAll: 'All',
    filterReady: 'Ready',
    filterExporting: 'Writing',
    filterPending: 'Pending',
    hudFps: 'FPS:',
    hudLoaded: 'Loaded Tiles:',
    hudControls: '<strong>LMB</strong> Orbit · <strong>RMB</strong> Pan · <strong>Dbl-Click</strong> Center · <strong>Wheel</strong> Zoom · <strong>WASD/QE</strong> Move · <strong>Shift</strong> Fast · <strong>F</strong> Show All',
    statusLoaded: 'Loaded',
    statusReady: 'Ready',
    statusExporting: 'Writing {done}/{total}',
    statusPending: 'Pending',
    tileSubReady: 'LOD {lod} · {size} · {splats} splats',
    tileSubExporting: 'Writing SOG ({done}/{total}) · {size}',
    tileSubPlyDone: 'PLY ready, waiting for SOG export',
    tileSubPending: 'Pending reconstruction...',
    btnLoad: 'Load',
    btnLoading: 'Loading',
    btnUnload: 'Unload',
    btnFocus: 'Focus',
    toastPickMiss: 'No visible splat under cursor',
    toastLoadFail: 'Failed to load {name}: {err}',
    toastAutoLoad: '{name} is ready, auto-loading...',
    toastSwitchedDir: 'Switched watched directory',
    toastDirMissing: 'Directory does not exist yet, waiting...',
    toastOpenedLocal: 'Opened local folder: {name}',
    toastNoFsApi: 'Folder selection requires desktop Chrome or Edge.',
    toastOpenFail: 'Failed to open folder: {err}',
    swUnsupported: 'Service Worker is not supported (requires HTTPS or localhost)',
    atPromptTitle: 'No SOG Tiles Found',
    atPromptDesc: 'No SOG tiles found in this folder. Point cloud and AT camera data detected. Load preview?',
    atPromptConfirm: 'Load Point Cloud + AT',
    atPromptCancel: 'Skip',
    atPointsLabel: 'AT Points',
    atCamerasLabel: 'AT Cameras',
    atLoadBtn: 'Load AT',
    atPointSizeLabel: 'Point Size:',
    atCamSizeLabel: 'Camera Size:',
    atLoading: 'Reading point cloud & AT ({pct}%)...',
    atLoadedToast: 'Loaded {points} points and {cameras} AT cameras',
    atLoadFail: 'Failed to load AT data: {err}',
  },
};

function detectInitialLang() {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved === 'zh' || saved === 'en') return saved;
  const nav = (navigator.language || navigator.languages?.[0] || 'en').toLowerCase();
  return nav.startsWith('zh') ? 'zh' : 'en';
}

let currentLang = detectInitialLang();
const listeners = new Set();

export function getLang() {
  return currentLang;
}

export function t(key, params) {
  const dict = MESSAGES[currentLang] || MESSAGES.en;
  let str = dict[key] ?? MESSAGES.en[key] ?? key;
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      str = str.replaceAll(`{${k}}`, String(v));
    }
  }
  return str;
}

export function applyI18nToDOM() {
  document.documentElement.lang = currentLang === 'zh' ? 'zh-CN' : 'en';
  const title = t('pageTitle');
  const desc = t('metaDesc');
  document.title = title;

  const setMeta = (selector, value) => {
    const el = document.querySelector(selector);
    if (el) el.setAttribute('content', value);
  };
  setMeta('meta[name="description"]', desc);
  setMeta('meta[itemprop="name"]', title);
  setMeta('meta[itemprop="description"]', desc);
  setMeta('meta[property="og:title"]', title);
  setMeta('meta[property="og:description"]', desc);
  setMeta('meta[name="twitter:title"]', title);
  setMeta('meta[name="twitter:description"]', desc);

  for (const el of document.querySelectorAll('[data-i18n]')) {
    el.textContent = t(el.dataset.i18n);
  }
  for (const el of document.querySelectorAll('[data-i18n-html]')) {
    el.innerHTML = t(el.dataset.i18nHtml);
  }
  for (const el of document.querySelectorAll('[data-i18n-title]')) {
    el.title = t(el.dataset.i18nTitle);
  }
  for (const el of document.querySelectorAll('[data-i18n-placeholder]')) {
    el.placeholder = t(el.dataset.i18nPlaceholder);
  }

  const langBtn = document.getElementById('btn-lang');
  if (langBtn) {
    langBtn.textContent = currentLang === 'zh' ? 'EN' : '中文';
  }
  const welcomeLangBtn = document.getElementById('btn-welcome-lang');
  if (welcomeLangBtn) {
    welcomeLangBtn.textContent = currentLang === 'zh' ? 'English' : '中文';
  }
}

export function setLang(lang) {
  if (lang !== 'zh' && lang !== 'en') return;
  currentLang = lang;
  localStorage.setItem(STORAGE_KEY, lang);
  applyI18nToDOM();
  for (const fn of listeners) fn(lang);
}

export function toggleLang() {
  setLang(currentLang === 'zh' ? 'en' : 'zh');
}

export function onLangChange(fn) {
  listeners.add(fn);
}

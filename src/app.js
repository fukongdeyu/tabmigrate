(function () {
  const dropZone = document.getElementById('dropZone');
  const fileInput = document.getElementById('fileInput');
  const fileNameEl = document.getElementById('fileName');
  const fileStateEl = document.getElementById('fileState');
  const sourceSelect = document.getElementById('sourceFormat');
  const targetSelect = document.getElementById('targetFormat');
  const swapButton = document.getElementById('swapButton');
  const convertButton = document.getElementById('convertButton');
  const statusEl = document.getElementById('status');
  const statsEl = document.getElementById('stats');
  const preserveOption = document.getElementById('preserveOption');
  const metadataButton = document.getElementById('metadataButton');
  const metadataInput = document.getElementById('metadataInput');
  const metadataNameEl = document.getElementById('metadataName');

  let currentFileContent = null;
  let currentFileName = '';
  let currentMetadataContent = null;
  let currentMetadataName = '';

  function showStatus(message, type) {
    statusEl.textContent = message;
    statusEl.className = 'status show ' + type;
  }

  function hideStatus() {
    statusEl.textContent = '';
    statusEl.className = 'status';
  }

  function readFile(file, callback) {
    const reader = new FileReader();
    reader.onload = event => callback(null, event.target.result);
    reader.onerror = () => callback(new Error('文件读取失败'));
    reader.readAsText(file);
  }

  function detectFormat(fileName) {
    const lowerName = fileName.toLowerCase();
    return TabMigrate.listFormats().find(format =>
      lowerName.endsWith((format.fileExt || '').toLowerCase())
    ) || null;
  }

  function setFileState(fileName) {
    currentFileName = fileName || '';
    fileNameEl.textContent = fileName ? '已选择：' + fileName : '';
    fileStateEl.textContent = fileName ? '已选择' : '未选择';
    fileStateEl.classList.toggle('ready', Boolean(fileName));
    dropZone.classList.toggle('has-file', Boolean(fileName));
  }

  function updateStats(counts) {
    document.getElementById('statScenarios').textContent = counts.scenarios;
    document.getElementById('statLinks').textContent = counts.links;
    document.getElementById('statFolders').textContent = counts.folders;
    document.getElementById('statPreserved').textContent = counts.preserved;
    statsEl.hidden = false;
  }

  function outputBaseName() {
    return currentFileName.replace(/\.[^.]+$/, '') + '_' + targetSelect.value;
  }

  function initFormats() {
    TabMigrate.listFormats().forEach(format => {
      const sourceOption = document.createElement('option');
      sourceOption.value = format.id;
      sourceOption.textContent = format.name;
      sourceSelect.appendChild(sourceOption);

      const targetOption = document.createElement('option');
      targetOption.value = format.id;
      targetOption.textContent = format.name;
      targetSelect.appendChild(targetOption);
    });

    sourceSelect.value = 'itab';
    targetSelect.value = 'leaftab';
    syncTargetOptions();
  }

  function syncTargetOptions() {
    const sourceId = sourceSelect.value;
    const options = Array.from(targetSelect.options);
    options.forEach(option => {
      option.disabled = option.value === sourceId;
    });
    if (targetSelect.value === sourceId) {
      const next = options.find(option => !option.disabled);
      if (next) targetSelect.value = next.value;
    }
  }

  function handleMetadataFile(file) {
    if (!file) return;

    readFile(file, (error, content) => {
      if (error) {
        showStatus(error.message, 'error');
        return;
      }

      try {
        TabMigrate.parseMetadata(content);
        currentMetadataContent = content;
        currentMetadataName = file.name;
        metadataNameEl.textContent = '已载入旧版恢复文件：' + file.name;
        showStatus('旧版恢复文件已载入，转换时会尝试恢复源格式专有内容。', 'info');
      } catch (parseError) {
        showStatus('恢复元数据无效：' + parseError.message, 'error');
      }
    });
  }

  function resetMetadataIfNeeded(mainFile, detectedFormat, metadataWasSelected) {
    if (metadataWasSelected || !currentMetadataContent) return;

    try {
      const metadata = TabMigrate.parseMetadata(currentMetadataContent);
      const mainBase = mainFile.name.replace(/\.[^.]+$/, '');
      const metadataBase = currentMetadataName.replace(/\.tabmigrate-meta\.json$/i, '');
      const sameFormat = !metadata.lastFormat ||
        !detectedFormat ||
        metadata.lastFormat === detectedFormat.id;
      const sameFile = !metadataBase || metadataBase === mainBase;

      if (sameFormat && sameFile) return;
    } catch (error) {
      // Invalid metadata is cleared together with unrelated metadata.
    }

    currentMetadataContent = null;
    currentMetadataName = '';
    metadataNameEl.textContent = '';
  }

  function handleFiles(fileList) {
    const files = Array.from(fileList || []);
    const metadataFile = files.find(file =>
      file.name.toLowerCase().endsWith('.tabmigrate-meta.json')
    );
    const mainFile = files.find(file => file !== metadataFile);

    if (metadataFile) handleMetadataFile(metadataFile);
    if (!mainFile) {
      showStatus('请选择一个备份文件。', 'error');
      return;
    }

    const detectedFormat = detectFormat(mainFile.name);
    if (detectedFormat) sourceSelect.value = detectedFormat.id;
    syncTargetOptions();
    resetMetadataIfNeeded(mainFile, detectedFormat, Boolean(metadataFile));

    currentFileContent = null;
    setFileState(mainFile.name);
    convertButton.disabled = true;
    statsEl.hidden = true;
    hideStatus();

    readFile(mainFile, (error, content) => {
      if (error) {
        setFileState('');
        showStatus(error.message, 'error');
        return;
      }

      currentFileContent = content;
      convertButton.disabled = false;
    });
  }

  function swapFormats() {
    const source = sourceSelect.value;
    sourceSelect.value = targetSelect.value;
    targetSelect.value = source;
    syncTargetOptions();
  }

  function convert() {
    if (!currentFileContent) {
      showStatus('请先选择备份文件。', 'error');
      return;
    }

    if (sourceSelect.value === targetSelect.value) {
      showStatus('源格式和目标格式不能相同。', 'error');
      return;
    }

    try {
      showStatus('正在转换...', 'info');
      const result = TabMigrate.convertDetailed(
        sourceSelect.value,
        targetSelect.value,
        currentFileContent,
        {
          metadata: currentMetadataContent,
          preserve: preserveOption.checked,
          sourceFileName: currentFileName
        }
      );
      const targetFormat = TabMigrate.getFormat(targetSelect.value);
      const outputName = outputBaseName() + (targetFormat.fileExt || '.json');

      updateStats(result.counts);
      TabMigrate.download(result.content, outputName);

      let message = '转换完成，已开始下载：' + outputName;
      if (result.counts.losses > 0) {
        message += '。有 ' + result.counts.losses + ' 项内容未直接映射。';
      }
      showStatus(message, 'success');
    } catch (error) {
      console.error(error);
      showStatus('转换失败：' + error.message, 'error');
    }
  }

  ['dragenter', 'dragover'].forEach(eventName => {
    dropZone.addEventListener(eventName, event => {
      event.preventDefault();
      dropZone.classList.add('dragover');
    });
  });

  ['dragleave', 'drop'].forEach(eventName => {
    dropZone.addEventListener(eventName, event => {
      event.preventDefault();
      dropZone.classList.remove('dragover');
    });
  });

  dropZone.addEventListener('drop', event => {
    handleFiles(event.dataTransfer.files);
  });

  dropZone.addEventListener('click', () => fileInput.click());
  dropZone.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      fileInput.click();
    }
  });

  fileInput.addEventListener('change', event => {
    handleFiles(event.target.files);
    fileInput.value = '';
  });

  metadataButton.addEventListener('click', () => metadataInput.click());
  metadataInput.addEventListener('change', event => {
    handleMetadataFile(event.target.files[0]);
    metadataInput.value = '';
  });
  swapButton.addEventListener('click', swapFormats);
  sourceSelect.addEventListener('change', syncTargetOptions);
  convertButton.addEventListener('click', convert);

  initFormats();
})();

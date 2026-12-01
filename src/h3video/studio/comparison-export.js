// Export the two decoded frames visible in the comparison player.
(() => {
  const panelWidth = 800;
  const panelHeight = 450;
  function drawPanel(ctx, video, left, name, region) {
    const scale = Math.min(panelWidth / video.videoWidth, panelHeight / video.videoHeight);
    const width = video.videoWidth * scale;
    const height = video.videoHeight * scale;
    const x = left + (panelWidth - width) / 2;
    const y = (panelHeight - height) / 2;
    ctx.drawImage(video, x, y, width, height);
    if (Array.isArray(region) && region.length === 4 && region.every(Number.isFinite)) {
      const [rx, ry, rw, rh] = region;
      ctx.strokeStyle = '#ffcf55';
      ctx.lineWidth = 2;
      ctx.strokeRect(x + rx * width, y + ry * height, rw * width, rh * height);
    }
    ctx.fillStyle = '#fff';
    ctx.font = '20px system-ui, sans-serif';
    ctx.fillText(name + ' · ' + video.currentTime.toFixed(3) + '초', left + 16, panelHeight + 32);
  }

  document.addEventListener('click', async event => {
    const button = event.target.closest?.('[data-compare-export]');
    if (!button) return;
    const panel = button.closest('[data-comparison]');
    const status = panel.querySelector('[data-compare-export-status]');
    const original = panel.querySelector('[data-compare-original]');
    const candidate = panel.querySelector('[data-compare-candidate]');
    if (![original, candidate].every(v => v && v.readyState >= 2 && !v.seeking && v.videoWidth > 0)) {
      status.textContent = '두 화면의 프레임이 준비된 뒤 저장하세요.';
      return;
    }
    button.disabled = true;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 2 * panelWidth;
      canvas.height = panelHeight + 48;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#121820';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      const region = JSON.parse(panel.dataset.compareRegion || 'null');
      drawPanel(ctx, original, 0, '원본', region);
      drawPanel(ctx, candidate, panelWidth, '교정 후보', region);
      const timestamp = Math.round(original.currentTime * 1000);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('PNG 생성 실패');
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = 'comparison-' + timestamp + 'ms.png';
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
      status.textContent = '원본과 후보의 비교 화면을 PNG로 내보냈습니다.';
    } catch (error) {
      status.textContent = error.name === 'SecurityError'
        ? '영상 서버가 프레임 내보내기를 허용하지 않습니다. 같은 영상을 파일로 열어 주세요.'
        : '비교 화면을 저장하지 못했습니다. 영상을 다시 확인해 주세요.';
    } finally {
      button.disabled = false;
    }
  });
})();

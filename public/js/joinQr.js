// The host may turn on a hotspot after starting the app. Refresh the
// address in place, without restarting the server or clearing the scene.
(() => {
  const image = document.getElementById('stageQrImg') || document.getElementById('qrImg');
  const url = document.getElementById('stageQrUrl') || document.getElementById('drawUrlText');
  const status = document.getElementById('clientsStatus');
  const picker = document.getElementById('qrNetwork');
  let pending, timer;
  let preferred = '';
  try { preferred = localStorage.getItem('studioQrIp') || ''; } catch {}

  function choose(ip) {
    preferred = ip;
    try { localStorage.setItem('studioQrIp', ip); } catch {}
  }

  function clear(message) {
    image.hidden = true;
    image.removeAttribute('src');
    url.textContent = message;
  }

  async function refresh() {
    clearTimeout(timer);
    pending?.abort();
    const request = new AbortController();
    pending = request;
    const timeout = setTimeout(() => request.abort(), 8000);
    try {
      const res = await fetch('/api/info' + (preferred ? '?ip=' + encodeURIComponent(preferred) : ''),
        { signal: request.signal, cache: 'no-store' });
      if (!res.ok) throw Error('Network info unavailable');
      const data = await res.json();
      if (request !== pending) return;
      const networks = data.networks || [];
      if (preferred && !networks.some(n => n.ip === preferred)) choose('');
      const key = JSON.stringify(networks);
      if (picker.dataset.networks !== key) {
        picker.replaceChildren(new Option('เลือกเครือข่ายอัตโนมัติ', ''));
        for (const { name, ip } of networks) picker.add(new Option(name + ' · ' + ip, ip));
        picker.dataset.networks = key;
      }
      picker.value = preferred;
      picker.hidden = networks.length < 2;
      if (status) status.textContent = `ออนไลน์ · จอใหญ่ ${data.clients.stages} · ผู้วาด ${data.clients.ipads}`;
      if (!data.drawUrl || !data.qrDataUrl) return clear('เชื่อมต่อ Wi-Fi หรือเปิด Hotspot เพื่อแสดง QR');
      if (image.getAttribute('src') !== data.qrDataUrl) image.src = data.qrDataUrl;
      image.hidden = false;
      url.textContent = data.drawUrl;
    } catch {
      if (request !== pending) return;
      clear('กำลังเชื่อมต่อกับเซิร์ฟเวอร์อีกครั้ง');
      if (status) status.textContent = 'ออฟไลน์';
    } finally {
      clearTimeout(timeout);
      if (request === pending) timer = setTimeout(refresh, 5000);
    }
  }

  picker.addEventListener('change', () => {
    choose(picker.value);
    clear('กำลังสร้าง QR…');
    refresh();
  });
  window.addEventListener('storage', event => {
    if (event.key !== 'studioQrIp') return;
    preferred = event.newValue || '';
    refresh();
  });
  window.addEventListener('online', refresh);
  refresh();
})();

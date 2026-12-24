const form = document.getElementById('pair');
const status = document.getElementById('status');
async function update() {
  try { const response = await chrome.runtime.sendMessage({ type: 'status' }); status.textContent = response.connected ? '✓ Connected to the desktop app' : response.message || 'Waiting for the desktop app'; }
  catch { status.textContent = 'Reload the extension and try again.'; }
}
form.addEventListener('submit', async event => {
  event.preventDefault();
  const token = document.getElementById('code').value.trim();
  if (!/^[a-f0-9]{48}$/.test(token)) { status.textContent = 'Copy the complete pairing code from the desktop app.'; return; }
  await chrome.runtime.sendMessage({ type: 'connect', token });
  document.getElementById('code').value = '';
  status.textContent = 'Connecting…';
});
update();
setInterval(update, 1500);

// Twitter Article Reader — Popup Script v2.0

const voiceSelect = document.getElementById('voice-select');
const speedRange  = document.getElementById('speed-range');
const speedValue  = document.getElementById('speed-value');

// ── Load saved settings ────────────────────────────────────────────────────

chrome.storage.sync.get({ rate: 1.0, voiceURI: '' }, ({ rate, voiceURI }) => {
  speedRange.value = rate;
  speedValue.textContent = `${parseFloat(rate).toFixed(1)}\u00D7`;
  populateVoices(voiceURI);
});

// ── Voice list ─────────────────────────────────────────────────────────────

function populateVoices(savedURI) {
  const voices = speechSynthesis.getVoices();
  while (voiceSelect.options.length > 1) voiceSelect.remove(1);
  for (const v of voices) {
    const opt = document.createElement('option');
    opt.value = v.voiceURI;
    opt.textContent = `${v.name} (${v.lang})`;
    if (v.voiceURI === savedURI) opt.selected = true;
    voiceSelect.appendChild(opt);
  }
}

// Voices load asynchronously in some browsers
speechSynthesis.onvoiceschanged = () => {
  chrome.storage.sync.get({ voiceURI: '' }, ({ voiceURI }) => populateVoices(voiceURI));
};

// ── Save on change ─────────────────────────────────────────────────────────

voiceSelect.addEventListener('change', () => {
  chrome.storage.sync.set({ voiceURI: voiceSelect.value });
});

speedRange.addEventListener('input', () => {
  const rate = parseFloat(speedRange.value);
  speedValue.textContent = `${rate.toFixed(1)}\u00D7`;
  chrome.storage.sync.set({ rate });
});

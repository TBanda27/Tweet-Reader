// Twitter Article Reader — Content Script v3.1
// Feed: reads any tweet in viewport. Article pages: reads full DraftJS article.
(function () {
  'use strict';

  if (window.__articleReaderLoaded) return;
  window.__articleReaderLoaded = true;

  // ── State ─────────────────────────────────────────────────────────────────

  let chunks       = [];
  let currentChunk = 0;
  let isPlaying    = false;
  let isPaused     = false;
  let keepaliveId  = null;

  let currentTweet  = null; // the tweet element whose text is queued
  let feedBtn       = null;
  let readerBtn     = null; // article-page idle button
  let bar           = null;
  let seenTweets    = new WeakSet();
  let intersectionObs = null;
  let mutationObs     = null;
  let pollTimer       = null;

  // ── Article text extraction (DraftJS) ─────────────────────────────────────

  function extractArticleChunks() {
    const result = [];
    // Title
    const titleEl = document.querySelector('[data-testid="twitter-article-title"]');
    if (titleEl) {
      const t = (titleEl.innerText || '').trim();
      if (t) result.push(t);
    }
    // Body: each .longform-unstyled block is one paragraph
    document.querySelectorAll('.longform-unstyled').forEach(block => {
      const text = (block.innerText || '').trim();
      if (text.length > 2) result.push(text);
    });
    return result;
  }

  // ── Tweet text extraction ─────────────────────────────────────────────────

  function extractTweetChunks(tweetEl) {
    const textEl = tweetEl.querySelector('[data-testid="tweetText"]');
    if (!textEl) return [];
    const full = (textEl.innerText || '').trim();
    if (!full) return [];
    // Split on newlines so multi-paragraph tweets chunk nicely
    return full.split('\n').map(s => s.trim()).filter(s => s.length > 0);
  }

  function tweetPreview(tweetEl) {
    const textEl = tweetEl.querySelector('[data-testid="tweetText"]');
    if (!textEl) return 'Tweet';
    const text = (textEl.innerText || '').trim().replace(/\n+/g, ' ');
    return text.length > 55 ? text.slice(0, 54) + '\u2026' : text;
  }

  // ── Settings ──────────────────────────────────────────────────────────────

  function getSettings(cb) {
    chrome.storage.sync.get({ rate: 1.0, voiceURI: '' }, cb);
  }

  // ── TTS ───────────────────────────────────────────────────────────────────

  function speakChunk(index) {
    if (index >= chunks.length) {
      isPlaying    = false;
      isPaused     = false;
      currentChunk = 0;
      stopKeepalive();
      updateBar();
      // On article pages, restore the "▶ Read Article" button after bar hides
      if (readerBtn) setTimeout(() => { if (readerBtn) readerBtn.hidden = false; }, 1600);
      return;
    }

    const utt = new SpeechSynthesisUtterance(chunks[index]);
    getSettings(({ rate, voiceURI }) => {
      utt.rate = rate;
      if (voiceURI) {
        const v = speechSynthesis.getVoices().find(v => v.voiceURI === voiceURI);
        if (v) utt.voice = v;
      }
      utt.onend = () => {
        if (!isPaused) {
          currentChunk = index + 1;
          updateBar();
          speakChunk(currentChunk);
        }
      };
      utt.onerror = e => {
        if (e.error !== 'interrupted') console.warn('[TweetReader]', e.error);
      };
      speechSynthesis.speak(utt);
    });
  }

  function startReading(newChunks) {
    chunks       = newChunks;
    currentChunk = 0;
    speechSynthesis.cancel();
    isPlaying = true;
    isPaused  = false;
    startKeepalive();
    speakChunk(0);
    updateBar();
  }

  function resumeReading() {
    isPaused  = false;
    isPlaying = true;
    speechSynthesis.resume();
    updateBar();
  }

  function pauseReading() {
    isPaused  = true;
    isPlaying = true;
    speechSynthesis.pause();
    updateBar();
  }

  function stopReading() {
    isPlaying    = false;
    isPaused     = false;
    currentChunk = 0;
    chunks       = [];
    speechSynthesis.cancel();
    stopKeepalive();
    updateBar();
  }

  function startKeepalive() {
    stopKeepalive();
    keepaliveId = setInterval(() => {
      if (isPlaying && !isPaused && speechSynthesis.paused) speechSynthesis.resume();
    }, 10000);
  }

  function stopKeepalive() {
    if (keepaliveId !== null) { clearInterval(keepaliveId); keepaliveId = null; }
  }

  // ── Reader button (#ar-reader-btn) ───────────────────────────────────────
  // Shown on article pages when content is ready but TTS hasn't started.

  function ensureReaderBtn() {
    if (readerBtn) return;
    readerBtn = document.createElement('button');
    readerBtn.id = 'ar-reader-btn';
    readerBtn.textContent = '\u25B6 Read Article';
    document.body.appendChild(readerBtn);

    readerBtn.addEventListener('click', () => {
      const articleChunks = extractArticleChunks();
      if (!articleChunks.length) return;
      readerBtn.hidden = true;
      showBar();
      startReading(articleChunks);
    });
  }

  function removeReaderBtn() {
    if (readerBtn) { readerBtn.remove(); readerBtn = null; }
  }

  // ── Feed button (#ar-feed-btn) ────────────────────────────────────────────
  // Fixed bottom-centre pill. Slides up when a tweet enters the viewport.

  function ensureFeedBtn() {
    if (feedBtn) return;
    feedBtn = document.createElement('button');
    feedBtn.id = 'ar-feed-btn';
    feedBtn.setAttribute('aria-label', 'Read tweet');
    feedBtn.innerHTML = '\u25B6 <span id="ar-feed-title"></span>';
    document.body.appendChild(feedBtn);

    feedBtn.addEventListener('click', () => {
      if (!currentTweet) return;
      const newChunks = extractTweetChunks(currentTweet);
      if (!newChunks.length) return;
      showBar();
      startReading(newChunks);
    });
  }

  function showFeedBtn(tweetEl) {
    if (readerBtn) return; // article reader takes priority
    currentTweet = tweetEl;
    ensureFeedBtn();
    document.getElementById('ar-feed-title').textContent = tweetPreview(tweetEl);
    feedBtn.classList.add('ar-visible');
  }

  function hideFeedBtn() {
    currentTweet = null;
    if (feedBtn) feedBtn.classList.remove('ar-visible');
  }

  function removeFeedBtn() {
    hideFeedBtn();
    if (feedBtn) { feedBtn.remove(); feedBtn = null; }
  }

  // ── Control bar (#ar-bar) ─────────────────────────────────────────────────
  // Fixed bottom-centre, shown while TTS is active.

  function ensureBar() {
    if (bar) return;
    bar = document.createElement('div');
    bar.id = 'ar-bar';
    bar.innerHTML = `
      <span id="ar-bar-progress"></span>
      <div class="ar-bar-controls">
        <button id="ar-btn-pause"  title="Pause">&#9646;&#9646;</button>
        <button id="ar-btn-resume" title="Resume" hidden>&#9654;</button>
        <button id="ar-btn-stop"   title="Stop">&#9632;</button>
      </div>
    `;
    document.body.appendChild(bar);

    document.getElementById('ar-btn-pause').addEventListener('click', pauseReading);
    document.getElementById('ar-btn-resume').addEventListener('click', resumeReading);
    document.getElementById('ar-btn-stop').addEventListener('click', () => {
      stopReading();
      hideBar();
    });
  }

  function showBar() {
    ensureBar();
    requestAnimationFrame(() => bar.classList.add('ar-visible'));
  }

  function hideBar() {
    if (!bar) return;
    bar.classList.remove('ar-visible');
    bar.addEventListener('transitionend', () => {
      if (bar && !bar.classList.contains('ar-visible')) { bar.remove(); bar = null; }
    }, { once: true });
  }

  function updateBar() {
    if (!bar) return;
    const progress  = document.getElementById('ar-bar-progress');
    const pauseBtn  = document.getElementById('ar-btn-pause');
    const resumeBtn = document.getElementById('ar-btn-resume');

    if (isPlaying && !isPaused) {
      const label = chunks.length > 1
        ? `Part ${currentChunk + 1} of ${chunks.length}`
        : 'Reading\u2026';
      progress.textContent = label;
      pauseBtn.hidden  = false;
      resumeBtn.hidden = true;
    } else if (isPaused) {
      progress.textContent = `Paused`;
      pauseBtn.hidden  = true;
      resumeBtn.hidden = false;
    } else {
      progress.textContent = `Done`;
      pauseBtn.hidden  = true;
      resumeBtn.hidden = true;
      // Auto-hide bar after a moment
      setTimeout(hideBar, 1500);
    }
  }

  // ── Article polling ───────────────────────────────────────────────────────
  // Runs on every page. If DraftJS content appears, the reader button takes
  // priority over the tweet feed button.

  function pollForArticle() {
    let attempts = 0;
    clearTimeout(pollTimer);
    const poll = () => {
      if (extractArticleChunks().length > 0) {
        hideFeedBtn();       // article takes priority
        ensureReaderBtn();
      } else if (attempts++ < 30) {
        pollTimer = setTimeout(poll, 500);
      }
    };
    poll();
  }

  // ── Tweet scanning ────────────────────────────────────────────────────────

  function scanForTweets() {
    // Every tweet on X is an <article data-testid="tweet">
    document.querySelectorAll('article[data-testid="tweet"]').forEach(tweet => {
      if (seenTweets.has(tweet)) return;
      seenTweets.add(tweet);
      intersectionObs.observe(tweet);
    });
  }

  function feedMode() {
    intersectionObs = new IntersectionObserver((entries) => {
      // Find the most-visible tweet (highest intersection ratio)
      let best = null;
      let bestRatio = 0;
      entries.forEach(entry => {
        if (entry.isIntersecting && entry.intersectionRatio > bestRatio) {
          bestRatio = entry.intersectionRatio;
          best = entry.target;
        }
      });

      if (best) {
        showFeedBtn(best);
      } else {
        // All observed entries left viewport — check if current tweet is still visible
        if (currentTweet) {
          const r = currentTweet.getBoundingClientRect();
          const inView = r.top < window.innerHeight && r.bottom > 0;
          if (!inView) hideFeedBtn();
        }
      }
    }, { threshold: [0, 0.25, 0.5, 0.75, 1.0] });

    scanForTweets();

    mutationObs = new MutationObserver(() => scanForTweets());
    mutationObs.observe(document.body, { childList: true, subtree: true });
  }

  function init() {
    feedMode();       // always watch for tweets
    pollForArticle(); // also check if there's a DraftJS article on this page
  }

  // ── Teardown ──────────────────────────────────────────────────────────────

  function teardown() {
    stopReading();
    clearTimeout(pollTimer);
    if (mutationObs)     { mutationObs.disconnect();     mutationObs = null; }
    if (intersectionObs) { intersectionObs.disconnect(); intersectionObs = null; }
    seenTweets = new WeakSet();
    removeFeedBtn();
    removeReaderBtn();
    if (bar) { bar.remove(); bar = null; }
    currentTweet = null;
  }

  // ── SPA navigation watcher ────────────────────────────────────────────────

  function watchNavigation() {
    const wrap = (original) => function (...args) {
      const result = original.apply(this, args);
      teardown();
      init();
      return result;
    };
    history.pushState    = wrap(history.pushState.bind(history));
    history.replaceState = wrap(history.replaceState.bind(history));
    window.addEventListener('popstate', () => { teardown(); init(); });
  }

  // ── Boot ──────────────────────────────────────────────────────────────────

  init();
  watchNavigation();

})();

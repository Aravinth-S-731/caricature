(async () => {
  const page = document.body.dataset.page || '';
  const STORAGE_KEY = 'exhibit_signature';
  let serverSession = null;

  function formatTime(date) {
    return date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  }

  function setTodayDate() {
    const dateEl = document.getElementById('today-date');
    if (!dateEl) return;
    dateEl.textContent = new Date().toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
  }

  function saveSignature(dataUrl) {
    try {
      sessionStorage.setItem(STORAGE_KEY, dataUrl);
    } catch (err) {
      console.warn('Could not save signature to session storage', err);
    }
  }

  function loadSignature() {
    try {
      return sessionStorage.getItem(STORAGE_KEY) || '';
    } catch (err) {
      return '';
    }
  }

  function setServerSessionData(session) {
    serverSession = session || null;
  }

  function getServerSessionData() {
    return serverSession;
  }

  async function fetchServerSession() {
    try {
      const res = await fetch('/session/resume');
      if (!res.ok) return null;
      const json = await res.json();
      if (!json.ok) return null;
      setServerSessionData(json.session);
      return json.session;
    } catch (err) {
      return null;
    }
  }

  function restoreClientStateFromServer() {
    const session = getServerSessionData();
    if (!session) return;
    if (session.signature_data && !loadSignature()) {
      saveSignature(session.signature_data);
    }
    if (session.quiz_answers && !sessionStorage.getItem('exhibit_quiz')) {
      try {
        sessionStorage.setItem('exhibit_quiz', JSON.stringify(session.quiz_answers));
      } catch (e) { /* ignore */ }
    }
  }

  // Clear local progress keys
  function clearLocalProgress() {
    try {
      sessionStorage.removeItem(STORAGE_KEY);
      sessionStorage.removeItem('exhibit_quiz');
      sessionStorage.removeItem('progress_last_reset');
    } catch (e) {
      console.warn('Could not clear session storage', e);
    }
  }

  function setLastPage(name) {
    if (serverSession) {
      serverSession.last_page = name;
    }
  }

  // send a minimal update to server-side session storage
  async function persistSessionState() {
    const payload = {
      last_page: serverSession?.last_page || null,
      signature_present: !!loadSignature(),
      signature_data: loadSignature() || null,
    };
    const q = sessionStorage.getItem('exhibit_quiz');
    if (q) {
      try { payload.quiz_answers = JSON.parse(q); } catch (e) { payload.quiz_answers = null; }
    }
    try {
      await fetch('/session/update', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    } catch (e) { /* ignore */ }
  }

  // attach restart button and check server reset/force state
  async function globalStatusCheck() {
    // if URL provides a resume code (sid or short) try to claim it
    try {
      const params = new URLSearchParams(window.location.search);
      const resume = params.get('resume') || params.get('sid');
      if (resume) {
        // attempt to claim as full sid or try to find full match by scanning sessions isn't available client-side
        const claimRes = await fetch('/session/claim?sid=' + encodeURIComponent(resume));
        if (claimRes.ok) {
          const js = await claimRes.json();
          setServerSessionData(js.session);
          restoreClientStateFromServer();
          if (js.session && js.session.last_page && page === 'sign') {
            window.location.href = '/' + js.session.last_page;
            return;
          }
        }
      }

      // initialize or fetch server session id (creates cookie if missing)
      try {
        await fetch('/session/init');
      } catch (e) {}

      const sdata = await fetchServerSession();
      restoreClientStateFromServer();
      if (sdata && sdata.last_page && page === 'sign') {
        window.location.href = '/' + sdata.last_page;
        return;
      }
    } catch (e) { /* ignore */ }

    const restartBtn = document.getElementById('restartBtn');
    const showResume = document.getElementById('showResume');
    if (showResume) {
      showResume.addEventListener('click', async () => {
        try {
          const r = await fetch('/session/resume');
          if (!r.ok) throw new Error('no session');
          const j = await r.json();
          if (j.ok && j.session_id) {
            alert('Resume code: ' + j.session_id.slice(0,8));
            return;
          }
        } catch (e) {
          alert('Could not get resume code');
        }
      });
    }
    if (restartBtn) {
      restartBtn.addEventListener('click', () => {
        clearLocalProgress();
        window.location.href = '/sign';
      });
    }

    try {
      const res = await fetch('/status');
      if (!res.ok) return;
      const data = await res.json();
      const serverLast = data.last_reset || null;
      const stored = sessionStorage.getItem('progress_last_reset') || null;
      if (serverLast && serverLast !== stored) {
        // admin reset happened — clear local progress and bounce to start
        clearLocalProgress();
        sessionStorage.setItem('progress_last_reset', serverLast);
        if (page !== 'sign') {
          window.location.href = '/sign';
          return;
        }
      } else if (serverLast && !stored) {
        sessionStorage.setItem('progress_last_reset', serverLast);
      }
    } catch (err) {
      // ignore network errors here
    }
  }

  await globalStatusCheck();

  if (page === 'sign') {
    setTodayDate();

    const canvas = document.getElementById('sigCanvas');
    const submitSig = document.getElementById('submitSig');
    const clearSig = document.getElementById('clearSig');
    if (!canvas || !submitSig || !clearSig) return;

    const ctx = canvas.getContext('2d');
    let drawing = false;
    let hasSignature = false;
    let lastX = 0;
    let lastY = 0;

    function resizeCanvas() {
      const rect = canvas.getBoundingClientRect();
      const ratio = window.devicePixelRatio || 1;
      canvas.width = rect.width * ratio;
      canvas.height = rect.height * ratio;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.lineWidth = 2.4;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#211E1A';
    }

    function getPos(e) {
      const rect = canvas.getBoundingClientRect();
      const point = e.touches ? e.touches[0] : e;
      return { x: point.clientX - rect.left, y: point.clientY - rect.top };
    }

    function startDraw(e) {
      drawing = true;
      const p = getPos(e);
      lastX = p.x;
      lastY = p.y;
    }

    function draw(e) {
      if (!drawing) return;
      e.preventDefault();
      const p = getPos(e);
      ctx.beginPath();
      ctx.moveTo(lastX, lastY);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
      lastX = p.x;
      lastY = p.y;
      if (!hasSignature) {
        hasSignature = true;
        submitSig.disabled = false;
      }
    }

    function stopDraw() {
      drawing = false;
    }

    resizeCanvas();
    window.addEventListener('resize', resizeCanvas);
    canvas.addEventListener('mousedown', startDraw);
    canvas.addEventListener('mousemove', draw);
    window.addEventListener('mouseup', stopDraw);
    canvas.addEventListener('touchstart', startDraw, { passive: true });
    canvas.addEventListener('touchmove', draw, { passive: false });
    canvas.addEventListener('touchend', stopDraw);

    clearSig.addEventListener('click', () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      hasSignature = false;
      submitSig.disabled = true;
    });

    submitSig.addEventListener('click', () => {
      if (!hasSignature) return;
      const signatureDataUrl = canvas.toDataURL('image/png');
      saveSignature(signatureDataUrl);
      setLastPage('contract');
      persistSessionState();
      window.location.href = '/contract';
    });

    return;
  }

  if (page === 'contract') {
    const contractBody = document.getElementById('contractBody');
    const toBonus = document.getElementById('toBonus');
    if (!contractBody || !toBonus) return;

    toBonus.style.display = 'none';

    const CONTRACT_TEXT = [
      { num: 'ARTICLE I — The Setup', body: 'I thought of buying LAC bangels for you, But as always luck is not at my side. But, there is something else that I wanted to do as well, So I put real thought into this. Not telling you what it is yet — you\'ll just have to wait a little.' },
      { num: 'ARTICLE II — The No-Asking Clause', body: 'You are not allowed to ask how much this cost me. That\'s my business, not yours. Just accept it and don\'t overthink it — some things aren\'t meant to be itemized.' },
      { num: 'ARTICLE III — Light Scolding, Not Actual Anger', body: 'You\'re allowed to be a little annoyed. A small "why did you even do this" is fine — cute, even. Even a light scolding is on the table. But real anger? Not covered under this agreement.' },
      { num: 'ARTICLE IV — Still Not Telling You', body: 'Don\'t ask what it is — I\'m not revealing it yet. Be patient. One small formality on the next page, and then everything becomes clear.' },
      { num: 'ARTICLE V — An Apology, In Advance', body: 'If it turns out you don\'t love it, or it\'s not quite what you expected — I\'m sorry, in advance. I tried. I did it with love. That\'s really the only part that matters.' },
    ];

    let typed = false;
    function startTypewriter() {
      if (typed) return;
      typed = true;
      let clauseIndex = 0;
      contractBody.innerHTML = '';

      function typeClause() {
        if (clauseIndex >= CONTRACT_TEXT.length) {
          toBonus.style.display = 'inline-block';
          return;
        }
        const clause = CONTRACT_TEXT[clauseIndex];
        const p = document.createElement('p');
        const label = document.createElement('span');
        label.className = 'clause-num';
        label.textContent = clause.num;
        p.appendChild(label);
        p.appendChild(document.createElement('br'));
        const textSpan = document.createElement('span');
        p.appendChild(textSpan);
        contractBody.appendChild(p);

        let i = 0;
        const speed = 12;
        function typeChar() {
          if (i < clause.body.length) {
            textSpan.textContent += clause.body[i];
            i += 1;
            setTimeout(typeChar, speed);
          } else {
            clauseIndex += 1;
            setTimeout(typeClause, 250);
          }
        }
        typeChar();
      }
      typeClause();
    }

    toBonus.addEventListener('click', () => {
      setLastPage('bonus');
      persistSessionState();
      window.location.href = '/bonus';
    });

    startTypewriter();
    return;
  }

  if (page === 'bonus') {
    // ensure user completed signature step
    if (!loadSignature()) {
      window.location.href = '/sign';
      return;
    }
    const unlockCountdown = document.getElementById('unlockCountdown');
    const flipHoursValue = document.getElementById('flipHoursValue');
    const flipMinutesValue = document.getElementById('flipMinutesValue');
    const flipSecondsValue = document.getElementById('flipSecondsValue');
    const submitBonusBtn = document.getElementById('submitBonus');
    const bonusForm = document.getElementById('bonusForm');
    const submitStatus = document.getElementById('submitStatus');
    const answerCount = document.getElementById('answerCount');
    let forceUnlockFromServer = false;
    const quizNames = Array.from({ length: 10 }, (_, idx) => `q${idx + 1}`);
    const quizGroups = quizNames.map(name => Array.from(document.querySelectorAll(`input[name="${name}"]`)));
    const quizItems = Array.from(document.querySelectorAll('.quiz-item'));
    const totalQuestions = quizItems.length;
    let currentQuestion = 0;
    const saveAnswerBtn = document.getElementById('saveAnswerBtn');
    if (!unlockCountdown || !flipHoursValue || !flipMinutesValue || !flipSecondsValue || !submitBonusBtn || !bonusForm || !submitStatus || !answerCount || quizGroups.some(group => group.length === 0)) return;

    const unlockBaseTime = new Date();
    unlockBaseTime.setHours(23, 30, 0, 0);
    const minUnlockTime = new Date(unlockBaseTime);
    minUnlockTime.setHours(22, 30, 0, 0);
    let displayed = { hours: '00', minutes: '00', seconds: '00' };

    function formatUnit(value) {
      return String(value).padStart(2, '0');
    }

    function getAnsweredCount() {
      return quizGroups.reduce((count, group) => count + (group.some(input => input.checked) ? 1 : 0), 0);
    }

    function updateAnswerCount() {
      answerCount.textContent = `Answered ${getAnsweredCount()} of ${totalQuestions}`;
    }

    function showQuestion(index) {
      quizItems.forEach((el, i) => {
        if (i === index) el.classList.remove('hidden'); else el.classList.add('hidden');
      });
      // if there's a radio already selected for this question, keep it; otherwise focus first input
      const inputs = quizItems[index].querySelectorAll('input');
      if (inputs && inputs[0]) inputs[0].focus();
      updateAnswerCount();
    }

    function getTargetTime(answeredCount) {
      const target = new Date(unlockBaseTime);
      const reductionMinutes = Math.min(answeredCount, 10) * 6;
      target.setMinutes(target.getMinutes() - reductionMinutes);
      if (target < minUnlockTime) target.setTime(minUnlockTime.getTime());
      return target;
    }

    function updateCountdown(diff) {
      const totalSeconds = Math.max(0, Math.ceil(diff / 1000));
      const hours = Math.floor(totalSeconds / 3600);
      const minutes = Math.floor((totalSeconds % 3600) / 60);
      const seconds = totalSeconds % 60;
      const next = {
        hours: formatUnit(hours),
        minutes: formatUnit(minutes),
        seconds: formatUnit(seconds),
      };

      function animateFlipValue(el, newText) {
        if (!el) return;
        if (el.textContent === newText) return;
        el.classList.add('flip-animate');
        // update the visible text slightly after the animation midpoint
        setTimeout(() => { el.textContent = newText; }, 180);
        // remove the class when animation ends
        setTimeout(() => { el.classList.remove('flip-animate'); }, 420);
      }

      animateFlipValue(flipHoursValue, next.hours);
      animateFlipValue(flipMinutesValue, next.minutes);
      animateFlipValue(flipSecondsValue, next.seconds);
      displayed = next;
    }

    // run timer immediately and then update every second
    updateTimer();
    const __countdown_interval = setInterval(updateTimer, 1000);

    function updateTimer() {
      const answeredCount = getAnsweredCount();
      const target = getTargetTime(answeredCount);
      const now = new Date();
      const diff = target - now;
      if (diff <= 0) {
        updateCountdown(0);
        unlockCountdown.textContent = 'Ready now. Proceed to the next page.';
        return true;
      }
      updateCountdown(diff);
      function formatTargetTime(t) {
        const now2 = new Date();
        if (t.toDateString() === now2.toDateString()) {
          return formatTime(t);
        }
        return t.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
      }
      const formattedTarget = formatTargetTime(target);
      unlockCountdown.textContent = `Unlocks at ${formattedTarget}`;
      return false;
    }

    // show a non-closable modal when admin force-unlock is active
    function showForcePopup() {
      if (document.getElementById('forceModalOverlay')) return;
      const overlay = document.createElement('div');
      overlay.id = 'forceModalOverlay';
      overlay.className = 'force-modal-overlay';
      overlay.tabIndex = -1;
      overlay.innerHTML = `
        <div class="force-modal" role="dialog" aria-modal="true">
          <h3>Privilege Granted</h3>
          <p>An administrator has granted you privilege to skip the quiz and proceed directly to the photo step.</p>
          <button class="btn btn-primary" id="forceProceed">Proceed to photo</button>
        </div>
      `;
      document.body.appendChild(overlay);
      const btn = document.getElementById('forceProceed');
      btn.focus();
      btn.addEventListener('click', () => {
        saveQuizAnswers();
        persistSessionState();
        setLastPage('photo');
        window.location.href = '/photo';
      });
      // prevent closing via Escape
      function blockKeys(e) { if (e.key === 'Escape') e.preventDefault(); }
      overlay.addEventListener('keydown', blockKeys);
    }

    function isTimeReady() {
      const answeredCount = getAnsweredCount();
      const target = getTargetTime(answeredCount);
      return new Date() >= target || forceUnlockFromServer;
    }

    function quizComplete() {
      return getAnsweredCount() === 10;
    }

    function updateSubmitState() {
      updateAnswerCount();
      updateTimer();
      const timeReady = isTimeReady();
      submitBonusBtn.disabled = !(quizComplete() && timeReady);
    }

    function saveQuizAnswers() {
      const answers = {};
      quizNames.forEach((name, index) => {
        answers[name] = quizGroups[index].find(input => input.checked)?.value || '';
      });
      sessionStorage.setItem('exhibit_quiz', JSON.stringify(answers));
      return answers;
    }

    quizGroups.flat().forEach(input => {
      input.addEventListener('change', updateSubmitState);
    });

    if (saveAnswerBtn) {
      saveAnswerBtn.addEventListener('click', (e) => {
        // check current question has an answer
        const currentGroup = quizGroups[currentQuestion] || [];
        const answered = currentGroup.find(i => i.checked);
        if (!answered) {
          submitStatus.textContent = 'Please choose an option for this question before continuing.';
          return;
        }
        // persist current answers
          saveQuizAnswers();
          persistSessionState();
        setLastPage('bonus');
        submitStatus.textContent = '';
        // advance
        if (getAnsweredCount() < totalQuestions) {
          currentQuestion = Math.min(totalQuestions - 1, currentQuestion + 1);
          showQuestion(currentQuestion);
        }
        updateSubmitState();
      });
    }

    // prefill answers and resume at next unanswered
    const stored = sessionStorage.getItem('exhibit_quiz');
    if (stored) {
      try {
        const parsed = JSON.parse(stored);
        quizNames.forEach((name, idx) => {
          const val = parsed[name];
          if (val) {
            const found = quizGroups[idx].find(i => i.value === val);
            if (found) found.checked = true;
          }
        });
      } catch (e) { /* ignore */ }
    }
    // resume at first unanswered
    let startIdx = 0;
    for (let i = 0; i < quizGroups.length; i++) {
      if (!quizGroups[i].some(input => input.checked)) { startIdx = i; break; }
      startIdx = i + 1;
    }
    if (quizItems.length > 0) showQuestion(Math.min(startIdx, quizItems.length - 1));

    // poll public status so admin force-unlock takes effect in the UI
    async function fetchForceStatus() {
      try {
        const res = await fetch('/status');
        if (!res.ok) return;
        const data = await res.json();
        forceUnlockFromServer = !!data.force_unlock;
        if (forceUnlockFromServer) showForcePopup();
        updateSubmitState();
      } catch (err) {
        // ignore network errors silently
      }
    }
    fetchForceStatus();
    setInterval(fetchForceStatus, 5000);

    bonusForm.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!quizComplete()) return;
      if (!isTimeReady()) {
        submitStatus.textContent = 'Not unlocked yet — wait for the unlock time or answer more questions.';
        return;
      }
      saveQuizAnswers();
      persistSessionState();
      setLastPage('photo');
      window.location.href = '/photo';
    });

    updateSubmitState();
    return;
  }

  if (page === 'photo') {
    // ensure previous steps exist unless admin has forced unlock
    if (!loadSignature()) {
      window.location.href = '/sign';
      return;
    }
    setLastPage('photo');
    const photoUpload = document.getElementById('photoUpload');
    const photoText = document.getElementById('photoText');
    const photoThumb = document.getElementById('photoThumb');
    const submitPhotoBtn = document.getElementById('submitPhoto');
    const photoForm = document.getElementById('photoForm');
    const photoStatus = document.getElementById('photoStatus');
    if (!photoUpload || !photoText || !photoThumb || !submitPhotoBtn || !photoForm || !photoStatus) return;

    // if quiz answers are missing and no force-unlock, redirect back to quiz
    let quizAnswersRaw = sessionStorage.getItem('exhibit_quiz') || '';
    if (!quizAnswersRaw) {
      const serverSession = getServerSessionData() || await fetchServerSession();
      restoreClientStateFromServer();
      quizAnswersRaw = sessionStorage.getItem('exhibit_quiz') || '';
      if (!quizAnswersRaw && (!serverSession || !serverSession.quiz_answers)) {
        fetch('/status').then(r => r.ok ? r.json() : null).then(data => {
          if (!data || !data.force_unlock) {
            window.location.href = '/bonus';
          }
        }).catch(() => { window.location.href = '/bonus'; });
      }
    }

    let selectedFile = null;
    let previewUrl = null;

    function updatePhotoState() {
      submitPhotoBtn.disabled = !selectedFile;
      photoText.textContent = selectedFile ? selectedFile.name : 'tap to choose one photo';
    }

    photoUpload.addEventListener('change', () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
        previewUrl = null;
      }
      selectedFile = photoUpload.files?.[0] || null;
      photoThumb.innerHTML = '';
      if (selectedFile) {
        previewUrl = URL.createObjectURL(selectedFile);
        const img = document.createElement('img');
        img.src = previewUrl;
        img.loading = 'lazy';
        img.decoding = 'async';
        photoThumb.appendChild(img);
      }
      updatePhotoState();
      persistSessionState();
    });

    photoForm.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!selectedFile) return;
      const signatureDataUrl = loadSignature();
      const quizAnswersRaw = sessionStorage.getItem('exhibit_quiz');
      if (!signatureDataUrl || !quizAnswersRaw) {
        photoStatus.textContent = 'Missing signature or quiz answers. Please return to the previous step.';
        return;
      }

      // Elements for progress
      const uploadProgress = document.getElementById('uploadProgress');
      const progressFill = document.getElementById('progressFill');
      const progressPercent = document.getElementById('progressPercent');
      const progressEta = document.getElementById('progressEta');

      submitPhotoBtn.disabled = true;
      photoStatus.textContent = '';
      uploadProgress.style.display = 'block';
      uploadProgress.setAttribute('aria-hidden', 'false');

      const fd = new FormData();
      fd.append('signature', signatureDataUrl);
      fd.append('quiz_answers', quizAnswersRaw);
      fd.append('photos', selectedFile);

      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/submit');

      let startTime = 0;
      xhr.upload.addEventListener('loadstart', () => {
        startTime = performance.now();
        progressPercent.textContent = '0%';
        progressEta.textContent = 'estimating…';
        progressFill.style.width = '0%';
      });

      xhr.upload.addEventListener('progress', (ev) => {
        if (!ev.lengthComputable) return;
        const loaded = ev.loaded;
        const total = ev.total;
        const pct = Math.round((loaded / total) * 100);
        progressFill.style.width = pct + '%';
        progressPercent.textContent = pct + '%';

        const now = performance.now();
        const elapsedMs = Math.max(1, now - startTime);
        const speedBytesPerMs = loaded / elapsedMs; // bytes per ms
        const remainingBytes = Math.max(0, total - loaded);
        const etaMs = speedBytesPerMs > 0 ? remainingBytes / speedBytesPerMs : 0;
        const etaSec = Math.ceil(etaMs / 1000);
        function formatEta(s) {
          if (s <= 0) return '0s';
          if (s < 60) return s + 's';
          const m = Math.floor(s / 60);
          const sec = s % 60;
          return m + 'm ' + sec + 's';
        }
        progressEta.textContent = 'ETA ' + formatEta(etaSec);
      });

      // when upload finished, server may still be processing — show that state
      xhr.upload.addEventListener('load', () => {
        progressEta.textContent = 'Waiting for server…';
      });

      xhr.addEventListener('load', () => {
        // response received
        try {
          const data = JSON.parse(xhr.responseText || '{}');
          if (data.ok) {
            sessionStorage.removeItem(STORAGE_KEY);
            sessionStorage.removeItem('exhibit_quiz');
            setLastPage('reveal');
            window.location.href = '/reveal';
            return;
          }
          photoStatus.textContent = data.error || 'Something went wrong — try again?';
        } catch (err) {
          photoStatus.textContent = 'Unexpected server response.';
        }
        submitPhotoBtn.disabled = false;
        uploadProgress.style.display = 'none';
        uploadProgress.setAttribute('aria-hidden', 'true');
      });

      xhr.addEventListener('error', () => {
        photoStatus.textContent = 'Upload failed — check connection.';
        submitPhotoBtn.disabled = false;
        uploadProgress.style.display = 'none';
        uploadProgress.setAttribute('aria-hidden', 'true');
      });

      xhr.send(fd);
    });

    return;
  }

  if (page === 'admin') {
    // Admin page has its own inline script, no extra init needed here.
    return;
  }
})();

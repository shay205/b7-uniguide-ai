/* =====================================================================
   UniGuide AI - app.js  (FRONTEND ONLY)

   FRONTEND INTEGRATION
   ---------------------------------------------------------------------
   Live mode calls the in-browser JavaScript AcademicAdvisor directly.
   The adapter normalizes its result for the existing chat and WHY/HOW UI.
   Mock mode remains available for demonstrations; no HTTP backend is used.
   After each answer the frontend fires "uniguide:response" and passes the
   advisor's original visualization data to the optional A-Frame controller.
   ===================================================================== */
(() => {
  'use strict';

  /* ---------- Helpers ---------- */
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } }
  };
  let toastTimer;
  function toast(msg) {
    const t = $('#toast'); if (!t) return;
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2400);
  }

  /* ---------- Configuration ---------- */
  const CONFIG = Object.assign({ mode: 'live' }, store.get('uniguide.config', {}));
  delete CONFIG.endpoint;

  const advisorReady = Promise.all([
    import('./js/AcademicAdvisor.js'),
    import('./js/BilingualAdvisor.js')
  ]).then(async ([advisorModule, bilingualModule]) => {
    const coreAdvisor = await advisorModule.AcademicAdvisor.create({ basePath: './knowledge/' });
    return { advisor: new bilingualModule.BilingualAdvisor(coreAdvisor) };
  }).catch(error => ({ error }));

  const sceneControllerReady = import('./js/AFrameController.js')
    .then(({ AFrameController }) => new AFrameController({ scene: document.querySelector('#ar-scene') }))
    .then(controller => {
      window.UniGuide3D = controller;
      return controller;
    })
    .catch(error => {
      console.error('A-Frame integration is unavailable:', error);
      return null;
    });

  /* ---------- DEMONSTRATION DATA (NOT official curriculum) ---------- */
  let COURSES = [
    { code: 'COM 111', title: 'Introduction to Programming', year: 1, prereqs: [], about: 'Foundation programming concepts.' },
    { code: 'MAT 111', title: 'Foundation Mathematics', year: 1, prereqs: [], about: 'Basic mathematics for computing.' },
    { code: 'COM 211', title: 'Data Structures', year: 2, prereqs: ['COM 111'], about: 'Lists, trees, graphs and their algorithms.' },
    { code: 'COM 212', title: 'Database Systems', year: 2, prereqs: ['COM 111'], about: 'Relational modelling and SQL.' },
    { code: 'MAT 211', title: 'Discrete Mathematics', year: 2, prereqs: ['MAT 111'], about: 'Logic, sets and graph theory.' },
    { code: 'COM 311', title: 'Algorithm Design', year: 3, prereqs: ['COM 211', 'MAT 211'], about: 'Algorithm analysis and design techniques.' },
    { code: 'COM 316', title: 'Artificial Intelligence and Expert Systems', year: 3, prereqs: ['COM 211', 'MAT 211'], about: 'Knowledge representation, rule-based reasoning and NLP basics.' },
    { code: 'COM 411', title: 'Machine Learning', year: 4, prereqs: ['COM 316'], about: 'Learning algorithms and evaluation.' }
  ];
  let byCode = Object.fromEntries(COURSES.map(c => [c.code, c]));
  function useAdvisorCatalog(advisor) {
    const courses = advisor.getCourses();
    if (!courses.length) return false;

    COURSES = courses.map(course => ({
      code: course.code,
      title: course.name || course.code,
      year: course.yearOfStudy || 0,
      prereqs: Array.isArray(course.prerequisites) ? course.prerequisites : [],
      credits: course.credits || 0,
      offeredSemesters: Array.isArray(course.offeredSemesters) ? course.offeredSemesters : [],
      about: `${course.credits || 0} credits`
    }));
    byCode = Object.fromEntries(COURSES.map(course => [course.code, course]));
    return true;
  }
  const normCode = s => { const m = String(s || '').toUpperCase().match(/([A-Z]{3})\s*-?\s*(\d{3})/); return m ? `${m[1]} ${m[2]}` : ''; };
  const ancestors = (code, seen = new Set()) => { (byCode[code]?.prereqs || []).forEach(p => { if (!seen.has(p)) { seen.add(p); ancestors(p, seen); } }); return seen; };
  const dependents = code => COURSES.filter(c => c.prereqs.includes(code)).map(c => c.code);
  const levelOf = (code, memo = {}) => memo[code] ?? (memo[code] = (byCode[code]?.prereqs || []).reduce((m, p) => Math.max(m, levelOf(p, memo) + 1), 0));

  const SUGGESTIONS = [
    'What are the prerequisites for registering for COM 316?',
    'What happens if I fail a unit?',
    'What is a supplementary examination?',
    'How do I apply for academic leave?',
    'What are the requirements for credit transfer?'
  ];
  const DEMO_REF = 'DEMONSTRATION DATA - not an official handbook clause. The real clause will be supplied by the knowledge base.';

  /* =====================================================================
     INTEGRATION ADAPTER  (replace mock with real NLP + Inference Engine)
     ===================================================================== */
  const UniGuideAdapter = {
    async ask(query, context = {}) {
      try {
        const raw = CONFIG.mode === 'live' ? await this.callAdvisor(query, context) : await this.callMock(query);
        return this.normalize(raw, query);
      } catch (err) {
        return this.errorResult(query, err);
      }
    },

    /** LIVE: call the existing JavaScript AcademicAdvisor directly. */
    async callAdvisor(query, context = {}) {
      const loaded = await advisorReady;
      if (loaded.error || !loaded.advisor) {
        throw new Error(`AcademicAdvisor could not be initialized: ${loaded.error?.message || 'advisor unavailable'}`);
      }

      const status = loaded.advisor.getKnowledgeStatus();
      if (!status.ok) {
        const error = new Error('The academic knowledge base could not be loaded. No academic decision was made.');
        error.failedFiles = status.failedFiles;
        error.knowledgeWarnings = status.warnings;
        throw error;
      }

      return loaded.advisor.answerStudentQuestion(
        query,
        context.studentProfile || {},
        context.providedFacts || {},
        context.options || {}
      );
    },

    /** Preserve advisor output while adapting the fields used by the existing frontend. */
    normalize(raw, query) {
      const r = raw || {};
      const entities = Array.isArray(r.entities)
        ? Object.fromEntries(r.entities.map(({ type, value }) => [type === 'courseCode' ? 'course_code' : type, value]))
        : (r.entities && typeof r.entities === 'object' ? { ...r.entities } : {});
      if (entities.courseCode && !entities.course_code) entities.course_code = entities.courseCode;

      const references = Array.isArray(r.policyReferences) ? r.policyReferences : [];
      const handbookReference = references
        .map(ref => `${ref.id}: ${ref.title}${ref.handbookReference ? ` (${ref.handbookReference})` : ''}`)
        .join('; ');
      const firedRules = Array.isArray(r.ruleChain) && r.ruleChain.length
        ? r.ruleChain
        : (Array.isArray(r.matchedRules) ? r.matchedRules : (Array.isArray(r.rules) ? r.rules : []));
      const explanation = [r.explanation, r.whyExplanation, r.howExplanation].filter(Boolean).join('\n\n');

      return {
        ...r,
        query: r.question ?? r.query ?? query,
        intent: r.intent ?? 'unknown',
        entities,
        answer: r.answer ?? r.response ?? 'The system returned no answer.',
        decision: r.decision ?? r.outcome?.label ?? r.decisionStatus ?? r.recommendation ?? '',
        explanation: explanation || r.why || '',
        firedRules,
        certaintyFactor: typeof r.certaintyFactor === 'number' ? r.certaintyFactor : (typeof r.cf === 'number' ? r.cf : null),
        handbookReference: r.handbookReference ?? r.reference ?? handbookReference,
        source: r.source ?? (r.decisionStatus ? 'JavaScript AcademicAdvisor' : (CONFIG.mode === 'live' ? 'JavaScript AcademicAdvisor' : 'Mock mode')),
        mock: !!r.mock
      };
    },

    errorResult(query, err) {
      const details = [
        ...(err.failedFiles || []).map(file => `Failed knowledge file: ${file}`),
        ...(err.knowledgeWarnings || [])
      ];
      const loadFailure = Array.isArray(err.failedFiles);
      const answer = loadFailure
        ? 'The academic knowledge base could not be loaded, so no academic decision was made.'
        : `The JavaScript AcademicAdvisor could not be initialized, so no academic decision was made. ${err.message}`;
      return {
        query,
        intent: 'error',
        entities: {},
        answer: details.length ? `${answer}\n${details.join('\n')}` : answer,
        decision: 'No decision',
        explanation: details.join('\n') || String(err.message),
        firedRules: [],
        certaintyFactor: null,
        handbookReference: '',
        source: 'JavaScript advisor error',
        mock: false,
        error: true,
        warnings: err.knowledgeWarnings || []
      };
    },

    async health() {
      const loaded = await advisorReady;
      if (loaded.error || !loaded.advisor) {
        return { ok: false, message: `AcademicAdvisor could not be initialized: ${loaded.error?.message || 'advisor unavailable'}` };
      }

      const status = loaded.advisor.getKnowledgeStatus();
      const lines = [
        `Knowledge base status: ${status.ok ? 'READY' : 'NOT READY'}`,
        ...Object.entries(status.files).map(([file, value]) => `${file}: ${value}`),
        ...status.warnings.map(warning => `Warning: ${warning}`)
      ];
      return { ok: status.ok, message: lines.join('\n') };
    },

    /* ---------- MOCK MODE (demonstration responses only) ---------- */
    async callMock(query) {
      await new Promise(r => setTimeout(r, 900 + Math.random() * 500)); // simulate latency
      const q = query.toLowerCase();
      const code = normCode(query);
      const base = { query, mock: true, source: 'MOCK MODE - demonstration data', handbookReference: DEMO_REF, entities: code ? { course_code: code } : {} };

      if (/credit transfer|transfer credit/.test(q)) return { ...base, intent: 'credit_transfer', decision: 'Possibly eligible - subject to review (demo)',
        explanation: 'Credit transfer usually needs prior units from a recognised institution, a transcript and an equivalence review.',
        answer: 'Demo answer: credit transfer normally requires an official transcript, unit descriptions and approval after an equivalence review. Confirm the exact requirements with the Academic Registry.',
        firedRules: [{ id: 'DEMO-CT-1', description: 'IF transcript provided AND units equivalent THEN transfer may be approved' }], certaintyFactor: 0.7 };
      if (/leave|defer/.test(q)) return { ...base, intent: 'academic_leave', decision: 'Apply before the leave period begins (demo)',
        explanation: 'Academic leave requests are normally submitted with a reason and supporting documents and need approval.',
        answer: 'Demo answer: submit a written request stating the reason and duration, attach supporting documents, and wait for approval before suspending studies.',
        firedRules: [{ id: 'DEMO-AL-1', description: 'IF reason documented AND request approved THEN leave granted' }], certaintyFactor: 0.75 };
      if (/supplementary|\bsupp\b/.test(q)) return { ...base, intent: 'exam_supplementary', decision: 'Supplementary examination may apply (demo)',
        explanation: 'A supplementary examination is a second sitting normally offered to students who narrowly failed a unit.',
        answer: 'Demo answer: a supplementary examination is a repeat sitting for a unit you did not pass, usually subject to eligibility rules and fees.',
        firedRules: [{ id: 'DEMO-EX-2', description: 'IF unit failed AND eligible for resit THEN supplementary allowed' }], certaintyFactor: 0.8 };
      if (/fail/.test(q)) return { ...base, intent: 'failed_unit', decision: 'Supplementary or retake may be required (demo)',
        explanation: 'Failing a unit normally leads to a supplementary examination or a retake, depending on the marks obtained.',
        answer: 'Demo answer: if you fail a unit you may be asked to sit a supplementary examination or retake the unit. Your progression may depend on the outcome.',
        firedRules: [{ id: 'DEMO-EX-1', description: 'IF unit mark below pass mark THEN supplementary OR retake' }, { id: 'DEMO-PR-1', description: 'IF outstanding units THEN progression may be conditional' }], certaintyFactor: 0.78 };
      if (/progress|next year/.test(q)) return { ...base, intent: 'progression', decision: 'Depends on units passed (demo)',
        explanation: 'Progression normally requires the prescribed units of the current year to be passed.',
        answer: 'Demo answer: progression depends on completing the required units; outstanding units may need to be cleared first.',
        firedRules: [{ id: 'DEMO-PR-1', description: 'IF all required units passed THEN progress to next year' }], certaintyFactor: 0.7 };
      if (/prerequisite|register|eligible|\bcom\s?\d{3}\b|\bmat\s?\d{3}\b/.test(q)) {
        if (!code) {
          return { ...base, intent: 'prerequisite_info', decision: 'Course code required', explanation: 'A course code is required to look up its demonstration prerequisites.', answer: 'Which unit do you mean? Please include a course code such as COM 316.', firedRules: [], certaintyFactor: null };
        }
        const c = byCode[code];
        if (!c) {
          return { ...base, intent: 'unknown', decision: 'Course not found in demonstration catalogue', explanation: `The demonstration catalogue does not contain ${code}.`, answer: `I could not find ${code} in the demonstration course catalogue. Check the course code or try a listed course.`, firedRules: [], certaintyFactor: null };
        }
        const pre = c.prereqs;
        return { ...base, entities: { course_code: c.code }, intent: 'course_registration',
          decision: pre.length ? `Eligible if you have passed: ${pre.join(', ')} (demo)` : 'No prerequisites listed (demo)',
          explanation: pre.length ? `In the demonstration data, ${c.code} (${c.title}) requires ${pre.join(' and ')}.` : `In the demonstration data, ${c.code} has no prerequisites.`,
          answer: pre.length ? `Demo answer: to register for ${c.code} - ${c.title}, you need ${pre.join(' and ')}. Check the Course Prerequisites page for the tree.` : `Demo answer: ${c.code} has no prerequisites in the demo data.`,
          firedRules: [{ id: 'DEMO-PRQ-1', description: `IF student has passed ${pre.join(' AND ') || 'nothing required'} THEN eligible for ${c.code}` }], certaintyFactor: 0.85 };
      }
      return { ...base, intent: 'unknown', decision: 'No matching rule (demo)', explanation: 'The mock responder did not recognise this question.',
        answer: 'I am in mock mode and only know a few sample topics: prerequisites, failed units, supplementary exams, academic leave and credit transfer. Try one of the suggested questions.', firedRules: [], certaintyFactor: null };
    }
  };
  window.UniGuideAdapter = UniGuideAdapter; // exposed so the teammate can inspect/test in the console

  /* ---------- State ---------- */
  const state = { view: 'dashboard', busy: false, results: new Map(), msgId: 0, selected: null, recent: store.get('uniguide.recent', []) };
  let sceneInitialized = false;
  let sceneInitializing = false;
  const TITLES = { dashboard: 'Dashboard', assistant: 'AI Academic Assistant', prerequisites: 'Course Prerequisites', exams: 'Examination Regulations', progression: 'Academic Progression', leave: 'Academic Leave', credit: 'Credit Transfer', explorer: '3D Academic Explorer', settings: 'Settings' };

  /* ---------- Navigation ---------- */
  function navigate(view) {
    if (!TITLES[view]) view = 'dashboard';
    state.view = view;
    $$('.view').forEach(v => v.classList.toggle('active', v.id === `view-${view}`));
    $$('.nav-item').forEach(n => n.classList.toggle('active', n.dataset.view === view));
    $('#page-title').textContent = TITLES[view];
    closeMenu(); window.scrollTo({ top: 0 });
    if (location.hash !== `#${view}`) history.replaceState(null, '', `#${view}`);
    if (view === 'explorer') {
      setTimeout(() => initExplorerScene(), 60);
      setTimeout(() => window.UniGuide3D?.onShow(), 180);
    }
    if (view === 'assistant') setTimeout(() => $('#chat-input')?.focus(), 80);
  }
  const openMenu = () => { $('#sidebar').classList.add('open'); $('#scrim').classList.add('open'); };
  const closeMenu = () => { $('#sidebar').classList.remove('open'); $('#scrim').classList.remove('open'); };

  /* ---------- Chat ---------- */
  function addMessage(role, html, opts = {}) {
    const log = $('#chat-log'); const id = ++state.msgId;
    const el = document.createElement('div');
    el.className = `msg ${role}${opts.error ? ' error' : ''}`; el.dataset.id = id;
    el.innerHTML = `<div class="avatar"><i class="fa-solid ${role === 'user' ? 'fa-user' : 'fa-robot'}"></i></div><div class="bubble">${html}</div>`;
    log.appendChild(el); log.scrollTop = log.scrollHeight;
    return { el, id };
  }
  const textToHtml = t => esc(t).replace(/\n/g, '<br>');

  function showTyping() {
    const m = addMessage('ai', '<span class="typing"><span></span><span></span><span></span></span>');
    m.el.id = 'typing-msg';
    return m.el;
  }

  function welcome() {
    const modeMessage = CONFIG.mode === 'mock'
      ? 'Currently in MOCK MODE: answers are demonstration data.'
      : 'Using the JavaScript NLP and expert-system advisor. Rules and regulations are illustrative.';
    addMessage('ai', `Hello! I am UniGuide AI. Ask me about prerequisites, examinations, progression, academic leave or credit transfer.<br><small class="muted">${esc(modeMessage)}</small>`);
  }

  async function sendQuery(text) {
    text = String(text ?? '').trim();
    if (!text || state.busy) return;
    if (state.view !== 'assistant') navigate('assistant');
    state.busy = true;
    const sendButton = $('#send-btn');
    const input = $('#chat-input');
    sendButton.disabled = true;
    addMessage('user', textToHtml(text));
    pushRecent(text);
    input.value = '';
    autoGrow();

    let typing;
    try {
      typing = showTyping();
      const result = await UniGuideAdapter.ask(text, {
        selectedCourse: state.selected,
        studentProfile: {},
        providedFacts: {},
        options: {}
      });

      typing.remove();
      const m = addMessage('ai', `${textToHtml(result.answer)}${result.mock ? '<br><small class="muted"><i class="fa-solid fa-flask"></i> Demo response</small>' : ''}<br><button class="why-link"><i class="fa-solid fa-brain"></i> Why / How</button>`, { error: result.error });
      state.results.set(m.id, result);
      m.el.querySelector('.why-link').addEventListener('click', () => renderExplain(result));
      renderExplain(result);
      reactToResult(result);
    } catch (error) {
      typing?.remove();
      const result = UniGuideAdapter.errorResult(text, error);
      const m = addMessage('ai', `${textToHtml(result.answer)}<br><button class="why-link"><i class="fa-solid fa-brain"></i> Why / How</button>`, { error: true });
      state.results.set(m.id, result);
      m.el.querySelector('.why-link').addEventListener('click', () => renderExplain(result));
      renderExplain(result);
    } finally {
      state.busy = false;
      sendButton.disabled = false;
      input.focus();
    }
  }

  function reactToResult(result) {
    document.dispatchEvent(new CustomEvent('uniguide:response', { detail: result }));
    const code = normCode(result.entities?.course_code || result.entities?.courseCode);
    if (code && byCode[code]) selectCourse(code, { quiet: true });
    sceneControllerReady.then(controller => controller?.react(result));
  }

  function clearChat() { $('#chat-log').innerHTML = ''; state.results.clear(); resetExplain(); welcome(); toast('Conversation cleared'); }

  async function askFrom3DKiosk() {
    const input = $('#kiosk-input');
    const text = String(input?.value || '').trim();
    if (!text) return toast('Type an academic question for the kiosk');
    input.disabled = true;
    const send = $('#kiosk-send');
    if (send) send.disabled = true;
    try {
      const result = await UniGuideAdapter.ask(text, {
        studentProfile: {},
        providedFacts: {},
        options: {}
      });
      renderExplain(result);
      reactToResult(result);
      toast(result.answer?.slice(0, 90) || 'Question processed');
      input.value = '';
    } catch (error) {
      const result = UniGuideAdapter.errorResult(text, error);
      renderExplain(result);
      sceneControllerReady.then(controller => controller?.react(result));
      toast(result.answer);
    } finally {
      input.disabled = false;
      if (send) send.disabled = false;
      input.focus();
    }
  }

  function autoGrow() { const t = $('#chat-input'); t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 120) + 'px'; }

  /* ---------- Recent queries ---------- */
  function pushRecent(q) { state.recent = [q, ...state.recent.filter(x => x !== q)].slice(0, 5); store.set('uniguide.recent', state.recent); renderRecent(); }
  function renderRecent() {
    const ul = $('#recent-list');
    ul.innerHTML = state.recent.length ? state.recent.map((q, i) => `<li><button data-i="${i}"><i class="fa-solid fa-clock-rotate-left"></i> ${esc(q)}</button></li>`).join('') : '<li class="muted small">No queries yet. Try the AI assistant.</li>';
    $$('button', ul).forEach(b => b.addEventListener('click', () => sendQuery(state.recent[+b.dataset.i])));
  }

  /* ---------- WHY / HOW panel ---------- */
  function resetExplain() { $('#ex-empty').hidden = false; $('#ex-body').hidden = true; }
  function renderExplain(r) {
    $('#ex-empty').hidden = true; $('#ex-body').hidden = false;
    $('#ex-decision').textContent = r.decision || 'No decision supplied';
    const ent = Object.entries(r.entities || {});
    $('#ex-entities').innerHTML = `<span class="chip"><b>intent:</b> ${esc(r.intent)}</span>` + ent.map(([k, v]) => `<span class="chip"><b>${esc(k)}:</b> ${esc(typeof v === 'object' ? JSON.stringify(v) : v)}</span>`).join('');
    $('#ex-why').textContent = r.explanation || 'No explanation supplied by the inference engine.';
    $('#ex-rules').innerHTML = r.firedRules?.length ? r.firedRules.map(x => {
      if (typeof x === 'string') return `<li>${esc(x)}</li>`;
      const label = [x.id, x.name].filter(Boolean).join(' - ');
      return `<li><b>${esc(label)}</b>${x.description ? `: ${esc(x.description)}` : ''}${typeof x.cf === 'number' ? ` <span class="muted">(CF ${x.cf})</span>` : ''}</li>`;
    }).join('') : '<li class="muted">No rules reported.</li>';
    const cf = r.certaintyFactor;
    $('#ex-cf-fill').style.width = typeof cf === 'number' ? `${Math.max(0, Math.min(1, cf)) * 100}%` : '0%';
    $('#ex-cf-text').textContent = typeof cf === 'number' ? `${cf.toFixed(2)}${r.mock ? ' (demo)' : ''}` : 'Not supplied';
    $('#ex-ref').textContent = r.handbookReference || 'No handbook reference supplied.';
    $('#ex-source').textContent = r.source || 'Unknown';
    $('#ex-json').textContent = JSON.stringify(r, null, 2);
  }

  /* ---------- Courses / prerequisite tree ---------- */
  function selectCourse(code, opts = {}) {
    code = normCode(code);
    const c = byCode[code];
    if (!c) { toast(`Course "${code || 'unknown'}" not found in demo data`); return false; }
    state.selected = code;
    $('#course-search').value = code;
    renderCourseInfo(code); renderTree(code);
    window.UniGuide3D?.selectCourse(code);
    return true;
  }

  function renderCourseInfo(code) {
    const c = byCode[code]; const anc = [...ancestors(code)]; const dep = dependents(code);
    const chip = x => `<button class="chip" data-course="${x}">${x}</button>`;
    $('#course-info').innerHTML = `
      <div class="cinfo-title"><div><h3>${esc(c.code)}</h3><b>${esc(c.title)}</b></div><span class="chip">Year ${c.year}</span></div>
      <p>${esc(c.about)}</p>
      <label class="muted small">DIRECT PREREQUISITES</label><div class="chips">${c.prereqs.length ? c.prereqs.map(chip).join('') : '<span class="muted">None</span>'}</div>
      <label class="muted small">FULL PREREQUISITE CHAIN</label><div class="chips">${anc.length ? anc.map(chip).join('') : '<span class="muted">None</span>'}</div>
      <label class="muted small">UNLOCKS</label><div class="chips">${dep.length ? dep.map(chip).join('') : '<span class="muted">Nothing further</span>'}</div>
      <div class="btn-row">
        <button class="btn btn-primary btn-sm" data-ask="What are the prerequisites for registering for ${esc(c.code)}?"><i class="fa-solid fa-robot"></i> Ask the assistant</button>
        <button class="btn btn-ghost btn-sm" data-go="explorer"><i class="fa-solid fa-cube"></i> View in 3D</button>
      </div>
      <p class="demo-tag"><i class="fa-solid fa-flask"></i> Demonstration data.</p>`;
  }

  /** Draws the subgraph: prerequisite chain + selected course + courses it unlocks. */
  function renderTree(code) {
    const nodes = [...new Set([...ancestors(code), code, ...dependents(code)])];
    const levels = {}; nodes.forEach(n => (levels[levelOf(n)] ||= []).push(n));
    const keys = Object.keys(levels).map(Number).sort((a, b) => a - b);
    const W = 140, H = 40, GX = 60, GY = 22;
    const maxRows = Math.max(...keys.map(k => levels[k].length));
    const width = keys.length * (W + GX) - GX + 20, height = maxRows * (H + GY) - GY + 20;
    const pos = {};
    keys.forEach((k, ci) => { const col = levels[k]; const off = (height - (col.length * (H + GY) - GY)) / 2; col.forEach((n, ri) => pos[n] = { x: 10 + ci * (W + GX), y: off + ri * (H + GY) }); });
    let edges = '';
    nodes.forEach(n => byCode[n].prereqs.filter(p => pos[p]).forEach(p => {
      const a = pos[p], b = pos[n]; const x1 = a.x + W, y1 = a.y + H / 2, x2 = b.x, y2 = b.y + H / 2;
      edges += `<path class="tedge" d="M${x1},${y1} C${x1 + 30},${y1} ${x2 - 30},${y2} ${x2},${y2}" marker-end="url(#arr)"/>`;
    }));
    const boxes = nodes.map(n => `<g class="tnode${n === code ? ' sel' : ''}" data-course="${n}" transform="translate(${pos[n].x},${pos[n].y})"><rect width="${W}" height="${H}" rx="10"/><text x="${W / 2}" y="17" text-anchor="middle" font-weight="700">${n}</text><text x="${W / 2}" y="31" text-anchor="middle">${esc(byCode[n].title.slice(0, 22))}</text></g>`).join('');
    $('#prereq-tree').innerHTML = `<svg viewBox="0 0 ${width} ${height}" width="${width}" role="img" aria-label="Prerequisite tree for ${code}"><defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="#9aa7d6"/></marker></defs>${edges}${boxes}</svg>`;
  }

  function searchCourse() {
    const raw = $('#course-search').value; const code = normCode(raw);
    if (!raw.trim()) return toast('Enter a course code, e.g. COM 316');
    if (!selectCourse(code)) $('#course-info').insertAdjacentHTML('afterbegin', '');
  }

  /* ---------- Exam regulations (demo data) ---------- */
  const EXAMS = {
    supplementary: { icon: 'fa-rotate', title: 'Supplementary examinations', text: 'A repeat sitting offered to students who did not pass a unit at the first attempt.', points: ['Usually offered after the main examination period', 'Eligibility depends on the marks obtained', 'Fees and deadlines are set by the university'], ask: 'What is a supplementary examination?' },
    special: { icon: 'fa-star', title: 'Special examinations', text: 'Granted when a student could not sit the main examination for a valid, documented reason.', points: ['Supporting evidence is normally required', 'Request must be approved before sitting', 'Handled separately from supplementary exams'], ask: 'What is a special examination?' },
    retake: { icon: 'fa-repeat', title: 'Retakes', text: 'Re-attending a unit when the pass mark was not reached and a repeat is required.', points: ['May require re-registering for the unit', 'Can affect progression', 'Limits on attempts may apply'], ask: 'What happens if I fail a unit?' },
    eligibility: { icon: 'fa-clipboard-check', title: 'Examination eligibility', text: 'Conditions a student must meet to sit an examination.', points: ['Registered for the unit', 'Fees requirements met', 'Attendance and coursework requirements satisfied'], ask: 'Am I eligible to sit my examinations?' }
  };
  function renderExams(key = 'supplementary') {
    $('#exam-tabs').innerHTML = Object.entries(EXAMS).map(([k, v]) => `<button class="tab${k === key ? ' active' : ''}" data-exam="${k}"><i class="fa-solid ${v.icon}"></i> ${v.title.split(' ')[0]}</button>`).join('');
    const e = EXAMS[key];
    $('#exam-content').innerHTML = `<h3>${e.title}</h3><p>${e.text}</p><ul>${e.points.map(p => `<li>${p}</li>`).join('')}</ul>
      <p class="demo-tag"><i class="fa-solid fa-flask"></i> Demonstration data - not official university regulations.</p>
      <button class="btn btn-primary" data-ask="${esc(e.ask)}"><i class="fa-solid fa-robot"></i> Ask the assistant</button>`;
    $$('[data-exam]').forEach(b => b.addEventListener('click', () => renderExams(b.dataset.exam)));
  }

  /* ---------- Reusable checklists (progression / leave / credit) ---------- */
  function initChecklist({ listId, barId, textId, storeKey, items, onChange }) {
    const saved = store.get(storeKey, {});
    const ul = $(`#${listId}`);
    ul.innerHTML = items.map((it, i) => `<li><label><input type="checkbox" data-i="${i}" ${saved[i] ? 'checked' : ''}> ${esc(it.label)}</label></li>`).join('');
    const update = () => {
      const checks = $$('input', ul).map(c => c.checked);
      store.set(storeKey, Object.fromEntries(checks.map((c, i) => [i, c])));
      const n = checks.filter(Boolean).length;
      $(`#${barId}`).style.width = `${(n / items.length) * 100}%`;
      $(`#${textId}`).textContent = `${n} of ${items.length} completed`;
      onChange?.(checks);
    };
    $$('input', ul).forEach(c => c.addEventListener('change', update)); update();
  }

  function initSections() {
    const units = COURSES.slice(0, 5);
    initChecklist({ listId: 'prog-units', barId: 'prog-bar', textId: 'prog-text', storeKey: 'uniguide.prog', items: units.map(c => ({ label: `${c.code} - ${c.title}` })) });
    $('#prog-check-btn').addEventListener('click', () => {
      const passed = $$('#prog-units input').map((c, i) => c.checked ? units[i].code : null).filter(Boolean);
      const ok = COURSES.filter(c => !passed.includes(c.code) && c.prereqs.every(p => passed.includes(p)));
      const box = $('#prog-result'); box.hidden = false;
      box.innerHTML = ok.length ? `<b>Units whose demo prerequisites you satisfy:</b><div class="chips">${ok.map(c => `<button class="chip" data-course="${c.code}">${c.code}</button>`).join('')}</div>` : 'No further units are unlocked by your current selection (demo data).';
    });
    initChecklist({ listId: 'leave-list', barId: 'leave-bar', textId: 'leave-text', storeKey: 'uniguide.leave', items: [{ label: 'Written application stating reason and duration' }, { label: 'Supporting documents (e.g. medical or financial)' }, { label: 'Clearance of outstanding fees (if required)' }, { label: 'Approval from the relevant office before leave begins' }] });
    initChecklist({ listId: 'credit-list', barId: 'credit-bar', textId: 'credit-text', storeKey: 'uniguide.credit', items: [{ label: 'Official transcript from the previous institution' }, { label: 'Unit descriptions / syllabi' }, { label: 'Units passed at a recognised institution' }, { label: 'Equivalence review requested' }] });
  }

  /* ---------- Settings ---------- */
  function updateModePills() {
    $$('[data-mode-pill]').forEach(p => { const live = CONFIG.mode === 'live'; p.classList.toggle('live', live); p.innerHTML = live ? '<i class="fa-solid fa-plug"></i> LIVE' : '<i class="fa-solid fa-flask"></i> MOCK MODE'; });
  }
  function initSettings() {
    $('#set-mode').value = CONFIG.mode;
    $('#set-save').addEventListener('click', () => {
      CONFIG.mode = $('#set-mode').value;
      store.set('uniguide.config', { mode: CONFIG.mode });
      updateModePills();
      toast('Settings saved');
    });
    $('#set-test').addEventListener('click', async () => {
      const status = $('#set-status');
      status.style.whiteSpace = 'pre-line';
      status.textContent = 'Testing AcademicAdvisor and knowledge files...';
      const health = await UniGuideAdapter.health();
      status.textContent = `${health.ok ? 'OK: ' : 'Failed: '}${health.message}`;
    });
    $('#set-reset-history').addEventListener('click', () => { state.recent = []; store.set('uniguide.recent', []); renderRecent(); toast('Saved history cleared'); });
    updateModePills();
  }

  /* ---------- Global event wiring (event delegation) ---------- */
  function wire() {
    document.addEventListener('click', e => {
      const go = e.target.closest('[data-go]'); if (go) return navigate(go.dataset.go);
      const ask = e.target.closest('[data-ask]'); if (ask) return sendQuery(ask.dataset.ask);
      const course = e.target.closest('[data-course]'); if (course) { navigate(state.view === 'explorer' ? 'explorer' : 'prerequisites'); return selectCourse(course.dataset.course); }
      const nav = e.target.closest('.nav-item'); if (nav) return navigate(nav.dataset.view);
    });
    $('#menu-btn').addEventListener('click', openMenu); $('#scrim').addEventListener('click', closeMenu);
    $('#send-btn').addEventListener('click', () => sendQuery($('#chat-input').value));
    $('#chat-input').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendQuery(e.target.value); } });
    $('#chat-input').addEventListener('input', autoGrow);
    $('#clear-btn').addEventListener('click', clearChat);
    $('#clear-recent').addEventListener('click', () => { state.recent = []; store.set('uniguide.recent', []); renderRecent(); });
    $('#kiosk-send')?.addEventListener('click', askFrom3DKiosk);
    $('#kiosk-input')?.addEventListener('keydown', e => {
      if (e.key === 'Enter') askFrom3DKiosk();
    });
    $('#kiosk-close')?.addEventListener('click', () => $('#kiosk-query')?.classList.remove('kiosk-active'));
    $('#ex-json-btn').addEventListener('click', () => { const j = $('#ex-json'); j.hidden = !j.hidden; });
    $('#course-search-btn').addEventListener('click', searchCourse);
    $('#course-search').addEventListener('keydown', e => { if (e.key === 'Enter') searchCourse(); });
    $('#back-dashboard-btn').addEventListener('click', () => navigate('dashboard'));
    const fullscreenButton = $('#fullscreen-toggle');
    const updateFullscreenButton = () => {
      const active = document.fullscreenElement === $('.scene-wrap');
      fullscreenButton.setAttribute('aria-label', active ? 'Exit fullscreen' : 'Enter fullscreen');
      fullscreenButton.innerHTML = active
        ? '<i class="fa-solid fa-compress"></i><span> Exit fullscreen</span>'
        : '<i class="fa-solid fa-expand"></i><span> Fullscreen</span>';
      requestAnimationFrame(() => window.UniGuide3D?.scene?.resize?.());
    };
    fullscreenButton.addEventListener('click', async () => {
      const sceneWrap = $('.scene-wrap');
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else if (sceneWrap?.requestFullscreen) await sceneWrap.requestFullscreen();
        else toast('Fullscreen is unavailable in this browser');
      } catch (error) {
        console.error('Could not change fullscreen mode:', error);
        toast('Could not change fullscreen mode');
      }
    });
    document.addEventListener('fullscreenchange', updateFullscreenButton);
    $('#tree-reset').addEventListener('click', () => window.UniGuide3D?.reset());
    window.addEventListener('hashchange', () => navigate(location.hash.slice(1)));
  }

  /* ---------- Init ---------- */
  async function initExplorerScene() {
    if (sceneInitialized || sceneInitializing) {
      window.UniGuide3D?.onShow();
      return;
    }
    sceneInitializing = true;
    const fallback = $('#scene-fallback');
    const controller = await sceneControllerReady;
    if (!controller) {
      sceneInitializing = false;
      if (fallback) fallback.hidden = false;
      return;
    }

    try {
      const ready = await controller.init({
        courses: COURSES,
        onSelect: (code) => selectCourse(code)
      });
      sceneInitialized = ready;
      if (fallback) fallback.hidden = ready;
      if (ready) {
        controller.onShow();
        if (state.selected) controller.selectCourse(state.selected);
      } else {
        console.warn('A-Frame scene could not create a WebGL context or had no measurable scene dimensions.');
      }
    } catch (error) {
      console.error('A-Frame scene initialization failed:', error);
      if (fallback) fallback.hidden = false;
    } finally {
      sceneInitializing = false;
    }
  }

  async function init() {
    const loaded = await advisorReady;
    if (loaded.error) {
      console.error('AcademicAdvisor could not be initialized:', loaded.error);
    } else if (loaded.advisor.getKnowledgeStatus().ok) {
      useAdvisorCatalog(loaded.advisor);
    }

    $('#course-list').innerHTML = COURSES.map(c => `<option value="${c.code}">${esc(c.title)}</option>`).join('');
    $('#course-chips').innerHTML = COURSES.map(c => `<button class="chip" data-course="${c.code}">${c.code}</button>`).join('');
    $('#suggestions').innerHTML = SUGGESTIONS.map(s => `<button class="chip" data-ask="${esc(s)}">${esc(s)}</button>`).join('');
    wire(); renderRecent(); renderExams(); initSections(); initSettings(); welcome();
    if (byCode['COM 316']) selectCourse('COM 316', { quiet: true });
    else if (COURSES.length) selectCourse(COURSES[0].code, { quiet: true });
    navigate(TITLES[location.hash.slice(1)] ? location.hash.slice(1) : 'dashboard');
  }
  document.addEventListener('DOMContentLoaded', () => {
    init().catch(error => {
      console.error('UniGuide AI initialization failed:', error);
      toast(`Application initialization failed: ${error.message}`);
    });
  });
})();
const DEFAULT_ORDER = [
  'summary', 'objective', 'education', 'skills', 'softSkills',
  'experience', 'internships', 'projects', 'certifications',
  'achievements', 'languages', 'interests', 'customSections'
];

const SECTION_TITLES = {
  summary: 'Professional Summary',
  objective: 'Career Objective',
  education: 'Education',
  skills: 'Technical Skills',
  softSkills: 'Soft Skills',
  experience: 'Work Experience',
  internships: 'Internships',
  projects: 'Projects',
  certifications: 'Certifications',
  achievements: 'Achievements',
  languages: 'Languages',
  interests: 'Interests',
  customSections: 'Custom Sections'
};

const DEFAULT_DESIGN = {
  fontFamily: 'sans',
  fontSize: 10.5,
  headingSize: 12.5,
  textColor: '#1f2937',
  accentColor: '#254d83',
  lineSpacing: 1.4,
  sectionSpacing: 14,
  pageMargin: 14,
  dateFormat: 'original',
  sectionOrder: [...DEFAULT_ORDER],
  hiddenSections: []
};

const blankResume = () => ({
  title: 'My Resume',
  name: '',
  role: '',
  email: '',
  phone: '',
  location: '',
  github: '',
  linkedin: '',
  portfolio: '',
  links: '',
  photo: '',
  summary: '',
  objective: '',
  skills: '',
  softSkills: '',
  certifications: '',
  achievements: '',
  languages: '',
  interests: '',
  template: 'classic',
  accent: '#254d83',
  education: [],
  experience: [],
  internships: [],
  projects: [],
  customSections: [],
  design: { ...DEFAULT_DESIGN, sectionOrder: [...DEFAULT_ORDER], hiddenSections: [] }
});

const appState = {
  config: null,
  user: null,
  csrfToken: '',
  hasPremiumTemplates: false,
  resumes: [],
  activeResumeId: null,
  resume: blankResume(),
  ordersData: { orders: [], submissions: [], entitlements: [], serviceRequests: [], deliveries: [] },
  activeOrder: null,
  modalTemplateId: null
};

const $ = id => document.getElementById(id);

function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text !== undefined && text !== null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}

function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), 2800);
}

async function apiFetch(url, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (opts.body && typeof opts.body === 'string' && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  if (appState.csrfToken && opts.method && opts.method !== 'GET') {
    headers['X-CSRF-Token'] = appState.csrfToken;
  }
  const res = await fetch(url, { ...opts, headers });
  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/pdf')) {
    if (!res.ok) throw new Error('PDF generation failed.');
    return res.blob();
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

function storageKey() {
  return appState.user ? `rf.draft.u${appState.user.id}` : 'rf.draft.anon';
}

function normalizeClientResume(raw) {
  const b = blankResume();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return b;
  const strKeys = ['title', 'name', 'role', 'email', 'phone', 'location', 'github', 'linkedin', 'portfolio', 'links', 'photo', 'summary', 'objective', 'skills', 'softSkills', 'certifications', 'achievements', 'languages', 'interests', 'template', 'accent'];
  for (const k of strKeys) {
    if (typeof raw[k] === 'string') b[k] = raw[k].slice(0, k === 'photo' ? 700000 : 5000);
  }
  if (!b.certifications && typeof raw.extras === 'string') b.certifications = raw.extras.slice(0, 5000);
  const normArr = (arr, cols) => Array.isArray(arr)
    ? arr.slice(0, 30).map(r => Array.from({ length: cols }, (_, i) => (typeof r?.[i] === 'string' ? r[i].slice(0, 4000) : '')))
    : [];
  b.education = normArr(raw.education, 5);
  b.experience = normArr(raw.experience, 4);
  b.internships = normArr(raw.internships, 4);
  b.projects = normArr(raw.projects, 4);
  if (Array.isArray(raw.customSections)) {
    b.customSections = raw.customSections.slice(0, 12).map((s, idx) => ({
      id: typeof s?.id === 'string' ? s.id : `custom_${idx + 1}`,
      title: typeof s?.title === 'string' ? s.title.slice(0, 120) : 'Custom Section',
      content: typeof s?.content === 'string' ? s.content.slice(0, 5000) : ''
    }));
  }
  const d = raw.design && typeof raw.design === 'object' ? raw.design : {};
  b.design = {
    ...DEFAULT_DESIGN,
    fontFamily: ['sans', 'serif', 'mono', 'editorial'].includes(d.fontFamily) ? d.fontFamily : 'sans',
    fontSize: Number(d.fontSize) || 10.5,
    headingSize: Number(d.headingSize) || 12.5,
    textColor: /^#[0-9a-f]{6}$/i.test(d.textColor || '') ? d.textColor : '#1f2937',
    accentColor: /^#[0-9a-f]{6}$/i.test(d.accentColor || b.accent || '') ? (d.accentColor || b.accent) : '#254d83',
    lineSpacing: Number(d.lineSpacing) || 1.4,
    sectionSpacing: Number(d.sectionSpacing) || 14,
    pageMargin: Number(d.pageMargin) || 14,
    dateFormat: ['original', 'short', 'iso'].includes(d.dateFormat) ? d.dateFormat : 'original',
    sectionOrder: Array.isArray(d.sectionOrder) ? [...new Set([...d.sectionOrder.filter(k => DEFAULT_ORDER.includes(k)), ...DEFAULT_ORDER])] : [...DEFAULT_ORDER],
    hiddenSections: Array.isArray(d.hiddenSections) ? d.hiddenSections.filter(k => DEFAULT_ORDER.includes(k)) : []
  };
  b.accent = b.design.accentColor;
  return b;
}

function saveDraftLocally() {
  try {
    localStorage.setItem(storageKey(), JSON.stringify(appState.resume));
    $('saveStatusText').textContent = 'Draft saved locally';
  } catch {
    $('saveStatusText').textContent = 'Local draft unavailable';
  }
}

function formatDateText(raw, mode) {
  const s = String(raw || '').trim();
  if (!s || mode === 'original') return s;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return s.replace(/\b(20\d{2}|19\d{2})[-/](0?[1-9]|1[0-2])\b/g, (_, y, m) => {
    const idx = Number(m) - 1;
    return mode === 'short' ? `${months[idx]} ${y}` : `${y}-${String(m).padStart(2, '0')}`;
  });
}

function appendFormattedRuns(container, text) {
  const src = String(text || '');
  const regex = /(\*\*[^*]+\*\*|\*[^*]+\*)/g;
  let last = 0;
  let m;
  while ((m = regex.exec(src)) !== null) {
    if (m.index > last) container.append(document.createTextNode(src.slice(last, m.index)));
    const tok = m[0];
    if (tok.startsWith('**') && tok.endsWith('**')) {
      container.append(el('strong', tok.slice(2, -2)));
    } else {
      container.append(el('em', tok.slice(1, -1)));
    }
    last = m.index + tok.length;
  }
  if (last < src.length) container.append(document.createTextNode(src.slice(last)));
}

function renderRichTextBlock(parent, text) {
  const lines = String(text || '').split('\n');
  let currentUl = null;
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) {
      currentUl = null;
      continue;
    }
    if (/^([•\-*]|\d+\.)\s+/.test(trimmed)) {
      if (!currentUl) {
        currentUl = el('ul');
        parent.append(currentUl);
      }
      const li = el('li');
      appendFormattedRuns(li, trimmed.replace(/^([•\-*]|\d+\.)\s+/, ''));
      currentUl.append(li);
    } else {
      currentUl = null;
      const p = el('p');
      appendFormattedRuns(p, trimmed);
      parent.append(p);
    }
  }
}

function getTplMeta(id) {
  return appState.config?.templates?.find(t => t.id === id) || { id: 'classic', name: 'ATS Classic', tier: 'free', layout: 'single' };
}

function isTemplateLocked(tplId) {
  const tpl = getTplMeta(tplId);
  return tpl.tier === 'premium' && !appState.hasPremiumTemplates;
}

// ---------------- LIVE RESUME RENDERER ----------------
function renderPaper(paperEl, resumeObj, forceTemplateId = null) {
  const r = resumeObj;
  const tplId = forceTemplateId || r.template || 'classic';
  const tpl = getTplMeta(tplId);
  const d = r.design || DEFAULT_DESIGN;
  const locked = isTemplateLocked(tplId);

  paperEl.className = `paper tpl-${tplId} font-${d.fontFamily}`;
  paperEl.style.setProperty('--r-accent', d.accentColor || '#254d83');
  paperEl.style.setProperty('--r-text', d.textColor || '#1f2937');
  paperEl.style.setProperty('--r-size', `${d.fontSize}pt`);
  paperEl.style.setProperty('--r-hsize', `${d.headingSize}pt`);
  paperEl.style.setProperty('--r-line', String(d.lineSpacing));
  paperEl.style.setProperty('--r-secgap', `${d.sectionSpacing}px`);
  paperEl.style.setProperty('--r-margin', `${d.pageMargin}mm`);
  paperEl.replaceChildren();

  if (paperEl.id === 'paper') {
    $('premiumLockOverlay').hidden = !locked;
    if (locked) $('lockedTplTitle').textContent = `${tpl.name} (Premium Template)`;
  }

  // If locked on main preview, render clean blurred/minimal placeholder (never unrestricted premium layout)
  if (locked && paperEl.id === 'paper') {
    const notice = el('div', null, 'r-head');
    notice.append(el('h1', r.name || 'Your Name'), el('div', r.role || 'Target Role', 'r-role'));
    paperEl.append(notice, el('p', 'Preview is locked until your Premium Resume (₹49) or eligible package is verified by the administrator.'));
    return;
  }

  const contacts = [r.email, r.phone, r.location, r.linkedin, r.github, r.portfolio, r.links].filter(Boolean);
  const buildHeader = () => {
    const head = el('div', null, 'r-head');
    const info = el('div');
    if (tplId === 'elegant') {
      const initials = (r.name || 'RF').split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();
      head.append(el('div', initials, 'r-monogram'));
    }
    info.append(el('h1', r.name || 'Your Full Name'));
    if (r.role || tplId === 'developer') {
      info.append(el('div', tplId === 'developer' ? `// ${r.role || 'Software Developer'}` : (r.role || 'Target Role'), 'r-role'));
    }
    if (tplId !== 'professional') {
      const cDiv = el('div', null, 'r-contact');
      contacts.forEach(c => cDiv.append(el('span', c)));
      info.append(cDiv);
    }
    head.append(info);
    if (tplId === 'professional') {
      const cDiv = el('div', null, 'r-contact');
      contacts.forEach(c => cDiv.append(el('span', c)));
      head.append(cDiv);
    }
    if (r.photo && tplId !== 'classic' && tplId !== 'minimal') {
      const img = el('img', null, 'r-photo');
      img.src = r.photo;
      img.alt = 'Profile photo';
      head.append(img);
    }
    return head;
  };

  const hidden = new Set(d.hiddenSections || []);
  const order = (d.sectionOrder || DEFAULT_ORDER).filter(k => !hidden.has(k));

  const renderSectionInto = (container, key) => {
    if (key === 'customSections') {
      for (const sec of (r.customSections || [])) {
        if (!sec.title.trim() && !sec.content.trim()) continue;
        container.append(el('h3', sec.title || 'Additional Information'));
        renderRichTextBlock(container, sec.content);
      }
      return;
    }
    if (Array.isArray(r[key])) {
      const rows = r[key].filter(row => row.some(c => String(c || '').trim()));
      if (!rows.length) return;
      container.append(el('h3', SECTION_TITLES[key]));
      for (const row of rows) {
        const item = el('div', null, 'r-item');
        const head = el('div', null, 'r-item-head');
        head.append(el('span', row[0] || ''), el('span', formatDateText(row[2] || '', d.dateFormat)));
        item.append(head);
        const subParts = [row[1], key === 'education' && row[4] ? `Score: ${row[4]}` : ''].filter(Boolean);
        if (subParts.length) item.append(el('div', subParts.join(' • '), 'r-item-sub'));
        if (row[3]) renderRichTextBlock(item, row[3]);
        container.append(item);
      }
      return;
    }
    const text = String(r[key] || '').trim();
    if (!text) return;
    container.append(el('h3', SECTION_TITLES[key]));
    if ((key === 'skills' || key === 'softSkills') && ['technical', 'developer', 'professional', 'two-column', 'modern-pro', 'creative', 'internship'].includes(tplId)) {
      const pills = el('div', null, 'r-pills');
      text.split(/[,\n]+/).map(s => s.trim()).filter(Boolean).forEach(s => pills.append(el('span', s, 'r-pill')));
      container.append(pills);
      return;
    }
    if (key === 'summary' && tplId === 'executive') {
      const box = el('div', null, 'r-summary-box');
      renderRichTextBlock(box, text);
      container.append(box);
      return;
    }
    renderRichTextBlock(container, text);
  };

  const twoColMap = {
    'modern-pro': { side: ['skills', 'softSkills', 'languages', 'certifications', 'interests'], right: false },
    corporate: { side: ['education', 'skills', 'softSkills', 'languages', 'certifications'], right: false, banner: true },
    creative: { side: ['summary', 'skills', 'softSkills', 'languages', 'interests'], right: false, fullSidebar: true },
    developer: { side: ['skills', 'certifications', 'education', 'languages'], right: true },
    internship: { side: ['education', 'skills', 'softSkills', 'languages', 'interests'], right: false },
    'two-column': { side: ['skills', 'softSkills', 'education', 'languages', 'certifications'], right: false },
    elite: { side: ['skills', 'softSkills', 'certifications', 'achievements', 'languages'], right: false, banner: true }
  };

  const colSpec = twoColMap[tplId];
  if (!colSpec) {
    paperEl.append(buildHeader());
    order.forEach(k => renderSectionInto(paperEl, k));
  } else if (colSpec.fullSidebar) {
    const sidebar = el('div', null, 'r-sidebar');
    if (r.photo) {
      const img = el('img', null, 'r-photo');
      img.src = r.photo;
      img.alt = 'Profile photo';
      img.style.marginBottom = '10px';
      sidebar.append(img);
    }
    sidebar.append(el('h1', r.name || 'Your Name'), el('div', r.role || 'Target Role', 'r-role'));
    const cDiv = el('div', null, 'r-contact');
    cDiv.style.marginTop = '8px';
    contacts.forEach(c => cDiv.append(el('span', c)));
    sidebar.append(cDiv);
    const sideSet = new Set(colSpec.side);
    order.filter(k => sideSet.has(k)).forEach(k => renderSectionInto(sidebar, k));
    const main = el('div', null, 'r-main');
    order.filter(k => !sideSet.has(k)).forEach(k => renderSectionInto(main, k));
    paperEl.append(sidebar, main);
  } else {
    paperEl.append(buildHeader());
    const grid = el('div', null, `tpl-two-grid${colSpec.right ? ' right' : ''}`);
    const sidebar = el('div', null, 'r-sidebar');
    const main = el('div', null, 'r-main');
    const sideSet = new Set(colSpec.side);
    order.filter(k => sideSet.has(k)).forEach(k => renderSectionInto(sidebar, k));
    order.filter(k => !sideSet.has(k)).forEach(k => renderSectionInto(main, k));
    if (colSpec.right) grid.append(main, sidebar);
    else grid.append(sidebar, main);
    paperEl.append(grid);
  }
}

// ---------------- BUILDER FORMS ----------------
const PERSONAL_FIELDS = [
  ['name', 'Full Name *'],
  ['role', 'Target Job Role'],
  ['email', 'Email Address'],
  ['phone', 'Phone Number'],
  ['location', 'City, Country'],
  ['linkedin', 'LinkedIn URL'],
  ['github', 'GitHub URL'],
  ['portfolio', 'Portfolio Website']
];

const ENTRY_SPECS = {
  education: {
    title: 'Education (Include CGPA / Percentage)',
    fields: ['Degree / Course', 'Institution / University', 'Dates (e.g. 2022–2026)', 'Highlights / Coursework', 'CGPA / Percentage']
  },
  experience: {
    title: 'Work Experience',
    fields: ['Job Title / Role', 'Company / Organisation', 'Dates', 'Key Responsibilities & Achievements (bullets supported)']
  },
  internships: {
    title: 'Internships',
    fields: ['Internship Role', 'Organisation', 'Dates', 'Work & Outcomes (bullets supported)']
  },
  projects: {
    title: 'Projects',
    fields: ['Project Name', 'Technologies / Repo Link', 'Dates', 'Project Description (bullets supported)']
  }
};

function buildPersonalGrid() {
  const grid = $('personalFieldsGrid');
  grid.replaceChildren();
  for (const [key, label] of PERSONAL_FIELDS) {
    const lbl = el('label', label, 'field-label');
    const inp = el('input');
    inp.dataset.rfield = key;
    inp.placeholder = label;
    inp.maxLength = 500;
    lbl.append(inp);
    grid.append(lbl);
  }
}

function rebuildBuilderForms() {
  const r = appState.resume;
  $('resumeTitleInput').value = r.title || 'My Resume';
  document.querySelectorAll('[data-rfield]').forEach(elNode => {
    elNode.value = r[elNode.dataset.rfield] || '';
  });

  $('removePhotoBtn').hidden = !r.photo;
  $('photoStatus').textContent = r.photo ? 'Profile photo attached' : 'No photo uploaded';

  // Dynamic Entries
  const container = $('dynamicEntriesContainer');
  container.replaceChildren();
  for (const [key, spec] of Object.entries(ENTRY_SPECS)) {
    const card = el('div', null, 'card');
    const head = el('div', null, 'card-head');
    head.append(el('h2', spec.title));
    const addBtn = el('button', `+ Add ${key.slice(0, -1).replace(/^\w/, c => c.toUpperCase())}`, 'btn sm');
    addBtn.type = 'button';
    addBtn.onclick = () => {
      if (r[key].length >= 30) return toast('Maximum 30 entries reached.');
      r[key].push(Array(spec.fields.length).fill(''));
      rebuildBuilderForms();
      updatePreviewAndSave();
    };
    head.append(addBtn);
    card.append(head);

    r[key].forEach((row, idx) => {
      const box = el('div', null, 'entry-box');
      const grid = el('div', null, 'grid-2');
      spec.fields.forEach((lblText, fIdx) => {
        const isDetails = fIdx === 3;
        const lbl = el('label', lblText, `field-label${isDetails ? ' wide' : ''}`);
        const inp = el(isDetails ? 'textarea' : 'input');
        inp.value = row[fIdx] || '';
        inp.maxLength = 4000;
        inp.oninput = () => {
          r[key][idx][fIdx] = inp.value;
          updatePreviewAndSave();
        };
        lbl.append(inp);
        grid.append(lbl);
      });
      box.append(grid);
      const actions = el('div', null, 'entry-actions');
      const upBtn = el('button', '↑ Move Up', 'btn sm');
      upBtn.type = 'button';
      upBtn.disabled = idx === 0;
      upBtn.onclick = () => {
        [r[key][idx - 1], r[key][idx]] = [r[key][idx], r[key][idx - 1]];
        rebuildBuilderForms();
        updatePreviewAndSave();
      };
      const rmBtn = el('button', 'Remove', 'btn sm danger-btn');
      rmBtn.type = 'button';
      rmBtn.onclick = () => {
        r[key].splice(idx, 1);
        rebuildBuilderForms();
        updatePreviewAndSave();
      };
      actions.append(upBtn, rmBtn);
      box.append(actions);
      card.append(box);
    });
    container.append(card);
  }

  // Custom Sections
  const csList = $('customSectionsList');
  csList.replaceChildren();
  (r.customSections || []).forEach((sec, idx) => {
    const box = el('div', null, 'entry-box');
    const titleLbl = el('label', 'Section Title', 'field-label');
    const titleInp = el('input');
    titleInp.value = sec.title || '';
    titleInp.maxLength = 120;
    titleInp.oninput = () => { sec.title = titleInp.value; updatePreviewAndSave(); };
    titleLbl.append(titleInp);

    const bodyLbl = el('label', 'Section Content', 'field-label');
    const bodyTa = el('textarea');
    bodyTa.value = sec.content || '';
    bodyTa.maxLength = 5000;
    bodyTa.oninput = () => { sec.content = bodyTa.value; updatePreviewAndSave(); };
    bodyLbl.append(bodyTa);

    const actions = el('div', null, 'entry-actions');
    const rmBtn = el('button', 'Remove Section', 'btn sm danger-btn');
    rmBtn.type = 'button';
    rmBtn.onclick = () => {
      r.customSections.splice(idx, 1);
      rebuildBuilderForms();
      updatePreviewAndSave();
    };
    actions.append(rmBtn);
    box.append(titleLbl, bodyLbl, actions);
    csList.append(box);
  });

  // Design controls sync
  const d = r.design;
  $('dFontFamily').value = d.fontFamily;
  $('dDateFormat').value = d.dateFormat;
  $('dFontSize').value = d.fontSize;
  $('dFontSizeVal').textContent = d.fontSize;
  $('dHeadingSize').value = d.headingSize;
  $('dHeadingSizeVal').textContent = d.headingSize;
  $('dTextColor').value = d.textColor;
  $('dAccentColor').value = d.accentColor;
  $('dLineSpacing').value = d.lineSpacing;
  $('dLineSpacingVal').textContent = d.lineSpacing;
  $('dSectionSpacing').value = d.sectionSpacing;
  $('dSectionSpacingVal').textContent = d.sectionSpacing;
  $('dPageMargin').value = d.pageMargin;
  $('dPageMarginVal').textContent = d.pageMargin;

  // Section order & visibility list
  const ordList = $('sectionOrderList');
  ordList.replaceChildren();
  const hiddenSet = new Set(d.hiddenSections || []);
  d.sectionOrder.forEach((secKey, idx) => {
    const row = el('div', null, 'entry-box');
    row.style.display = 'flex';
    row.style.alignItems = 'center';
    row.style.justifyContent = 'space-between';
    row.style.gap = '8px';

    const left = el('label', null, 'check-row');
    left.style.margin = '0';
    const cb = el('input');
    cb.type = 'checkbox';
    cb.checked = !hiddenSet.has(secKey);
    cb.onchange = () => {
      if (cb.checked) d.hiddenSections = d.hiddenSections.filter(k => k !== secKey);
      else if (!d.hiddenSections.includes(secKey)) d.hiddenSections.push(secKey);
      updatePreviewAndSave();
    };
    left.append(cb, el('span', SECTION_TITLES[secKey] || secKey));

    const btns = el('div');
    btns.style.display = 'flex';
    btns.style.gap = '4px';
    const up = el('button', '↑', 'btn sm');
    up.type = 'button';
    up.disabled = idx === 0;
    up.onclick = () => {
      [d.sectionOrder[idx - 1], d.sectionOrder[idx]] = [d.sectionOrder[idx], d.sectionOrder[idx - 1]];
      rebuildBuilderForms();
      updatePreviewAndSave();
    };
    const dn = el('button', '↓', 'btn sm');
    dn.type = 'button';
    dn.disabled = idx === d.sectionOrder.length - 1;
    dn.onclick = () => {
      [d.sectionOrder[idx + 1], d.sectionOrder[idx]] = [d.sectionOrder[idx], d.sectionOrder[idx + 1]];
      rebuildBuilderForms();
      updatePreviewAndSave();
    };
    btns.append(up, dn);
    row.append(left, btns);
    ordList.append(row);
  });

  if ($('previewTemplateSelect').options.length) {
    $('previewTemplateSelect').value = r.template || 'classic';
  }
}

function updatePreviewAndSave() {
  saveDraftLocally();
  renderPaper($('paper'), appState.resume);
}

// ---------------- TEMPLATE GALLERY ----------------
function populateTemplateControls() {
  const tpls = appState.config?.templates || [];
  const sel = $('previewTemplateSelect');
  sel.replaceChildren();
  const freeGroup = el('optgroup');
  freeGroup.label = 'Free Templates (6)';
  const premGroup = el('optgroup');
  premGroup.label = 'Premium Templates (10)';

  const cats = new Set();
  tpls.forEach(t => {
    cats.add(t.category);
    const opt = el('option', `${t.name}${t.tier === 'premium' ? (appState.hasPremiumTemplates ? ' ★ Unlocked' : ' 🔒 Premium') : ' (Free)'}`);
    opt.value = t.id;
    if (t.tier === 'free') freeGroup.append(opt);
    else premGroup.append(opt);
  });
  sel.append(freeGroup, premGroup);
  sel.value = appState.resume.template || 'classic';

  const catSel = $('tplCategorySelect');
  catSel.replaceChildren(el('option', 'All Categories'));
  catSel.firstChild.value = '';
  [...cats].sort().forEach(c => {
    const o = el('option', c);
    o.value = c;
    catSel.append(o);
  });

  renderGallery();
}

function renderThumbnail(tpl) {
  const thumb = el('div', null, 'tpl-thumb');
  const bar = el('div', null, 'thumb-bar');
  bar.style.background = tpl.defaultAccent || '#2563eb';
  if (tpl.layout === 'single') {
    if (tpl.id === 'classic' || tpl.id === 'executive' || tpl.id === 'elegant') {
      bar.style.width = '55%';
      bar.style.margin = '0 auto';
      bar.style.height = '10px';
    }
    thumb.append(bar, el('div', null, 'thumb-line short'), el('div', null, 'thumb-line'), el('div', null, 'thumb-line'), el('div', null, 'thumb-line short'), el('div', null, 'thumb-line'));
  } else {
    if (tpl.layout === 'banner-two-col') thumb.append(bar);
    const cols = el('div', null, 'thumb-cols');
    const c1 = el('div');
    const c2 = el('div');
    if (tpl.layout === 'sidebar-colored') {
      c1.style.background = tpl.defaultAccent;
      c1.style.borderRadius = '4px';
      c1.style.padding = '5px';
    } else {
      c1.style.background = '#f1f5f9';
      c1.style.padding = '5px';
    }
    c1.append(el('div', null, 'thumb-line'), el('div', null, 'thumb-line short'), el('div', null, 'thumb-line'));
    c2.append(el('div', null, 'thumb-line short'), el('div', null, 'thumb-line'), el('div', null, 'thumb-line'), el('div', null, 'thumb-line short'));
    if (tpl.layout === 'two-column-right') cols.append(c2, c1);
    else cols.append(c1, c2);
    thumb.append(cols);
  }
  return thumb;
}

function renderGallery() {
  const grid = $('templateGalleryGrid');
  grid.replaceChildren();
  const q = $('tplSearchInput').value.trim().toLowerCase();
  const cat = $('tplCategorySelect').value;
  const tier = $('tplTierSelect').value;

  const list = (appState.config?.templates || []).filter(t => {
    if (cat && t.category !== cat) return false;
    if (tier && t.tier !== tier) return false;
    if (q && !`${t.name} ${t.category} ${t.description}`.toLowerCase().includes(q)) return false;
    return true;
  });

  if (!list.length) {
    grid.append(el('p', 'No templates match your search filter.'));
    return;
  }

  for (const t of list) {
    const card = el('div', null, 'tpl-card');
    const top = el('div', null, 'card-head');
    top.append(el('h3', t.name));
    const badge = el('span', t.tier === 'free' ? 'Free' : (appState.hasPremiumTemplates ? 'Unlocked ★' : 'Premium · ₹49'), `badge ${t.tier}`);
    top.append(badge);

    const meta = el('div', `${t.category} • ${t.layout === 'single' ? 'Single Column' : 'Two Column'}`, '');
    meta.style.fontSize = '12px';
    meta.style.color = '#64748b';
    const desc = el('p', t.description);
    desc.style.fontSize = '13px';
    desc.style.margin = '0';
    desc.style.flex = '1';

    const btns = el('div');
    btns.style.display = 'flex';
    btns.style.gap = '8px';
    const prevBtn = el('button', 'Preview', 'btn sm');
    prevBtn.type = 'button';
    prevBtn.onclick = () => openTemplateModal(t);
    const useBtn = el('button', 'Use Template', 'btn sm primary');
    useBtn.type = 'button';
    useBtn.onclick = () => selectTemplate(t.id);
    btns.append(prevBtn, useBtn);

    card.append(top, renderThumbnail(t), meta, desc, btns);
    grid.append(card);
  }
}

function selectTemplate(templateId) {
  appState.resume.template = templateId;
  $('previewTemplateSelect').value = templateId;
  updatePreviewAndSave();
  switchView('builder');
  toast(`Switched template to ${getTplMeta(templateId).name}. Your entered data is preserved.`);
}

function openTemplateModal(tpl) {
  appState.modalTemplateId = tpl.id;
  $('tplModalTitle').textContent = `${tpl.name} (${tpl.tier === 'free' ? 'Free' : 'Premium'})`;
  $('tplModalDesc').textContent = tpl.description;
  const body = $('tplModalBody');
  body.replaceChildren();
  if (tpl.tier === 'premium' && !appState.hasPremiumTemplates) {
    const notice = el('div', 'This is a protected Premium template. Purchase Premium Resume (₹49) or an eligible package and wait for administrator verification to preview & export your resume in this layout.', 'alert warn');
    body.append(notice, renderThumbnail(tpl));
  } else {
    const miniPaper = el('article', null, 'paper');
    miniPaper.style.minHeight = '480px';
    miniPaper.style.transform = 'scale(0.85)';
    miniPaper.style.transformOrigin = 'top center';
    renderPaper(miniPaper, appState.resume, tpl.id);
    body.append(miniPaper);
  }
  $('templatePreviewDialog').showModal();
}

// ---------------- PRICING & CHECKOUT ----------------
function renderPricing() {
  const paidOn = Boolean(appState.config?.paidServicesEnabled);
  $('paidPausedAlert').hidden = paidOn;
  const grid = $('pricingGrid');
  grid.replaceChildren();

  for (const pkg of (appState.config?.packages || [])) {
    const card = el('div', null, `price-card${pkg.id === 'premium_resume' ? ' featured' : ''}`);
    const top = el('div');
    const badgeText = pkg.priceInr === 0 ? 'FREE FOREVER' : (pkg.kind === 'digital' ? 'INSTANT UNLOCK AFTER APPROVAL' : 'MANUAL SERVICE BY ADMIN');
    top.append(
      el('span', badgeText, `badge ${pkg.priceInr === 0 ? 'free' : 'premium'}`),
      el('h3', pkg.name),
      el('div', `₹${pkg.priceInr}`, 'price-amount'),
      el('p', pkg.tagline)
    );
    top.lastChild.style.fontSize = '13px';
    top.lastChild.style.color = '#475569';

    const ul = el('ul', null, 'price-list');
    pkg.features.forEach(f => ul.append(el('li', f)));
    top.append(ul);

    const btn = el('button', null, `btn ${pkg.priceInr === 0 ? '' : 'primary'}`);
    btn.type = 'button';
    if (pkg.priceInr === 0) {
      btn.textContent = 'Currently Active (Go to Builder)';
      btn.onclick = () => switchView('builder');
    } else if (!paidOn) {
      btn.textContent = 'Paused Pending Launch Approval';
      btn.disabled = true;
    } else {
      btn.textContent = `Pay ₹${pkg.priceInr} via UPI QR`;
      btn.onclick = () => startOrderCheckout(pkg.id);
    }

    card.append(top, btn);
    grid.append(card);
  }
}

async function startOrderCheckout(packageId) {
  try {
    const data = await apiFetch('/api/orders', {
      method: 'POST',
      body: JSON.stringify({ packageId })
    });
    openCheckoutForOrder(data.order);
    await loadOrdersDashboard();
  } catch (err) {
    toast(err.message);
  }
}

function openCheckoutForOrder(order) {
  appState.activeOrder = order;
  $('coOrderCode').textContent = order.order_code;
  $('coCustomerName').textContent = appState.user?.name || appState.user?.email || '';
  $('coPackageName').textContent = order.package_name;
  $('coAmount').textContent = order.amount_inr;
  $('coAmountStep').textContent = order.amount_inr;
  $('coQrImg').src = `/api/payment/qr?ts=${Date.now()}`;
  $('coQrDownloadLink').href = '/api/payment/qr?download=1';
  $('coUtrInput').value = '';
  $('coPayerNote').value = '';
  $('coSubmitResult').hidden = true;
  $('checkoutPanel').hidden = false;
  $('checkoutPanel').scrollIntoView({ behavior: 'smooth' });
}

// ---------------- SAVED RESUMES & DASHBOARD ----------------
async function loadResumesList() {
  const data = await apiFetch('/api/resumes');
  appState.resumes = data.resumes || [];
  const sel = $('activeResumeSelect');
  sel.replaceChildren();
  const draftOpt = el('option', '-- Current Unsaved / Local Draft --');
  draftOpt.value = '';
  sel.append(draftOpt);
  appState.resumes.forEach(item => {
    const opt = el('option', `${item.title || item.name || 'Untitled'} (${getTplMeta(item.template).name})`);
    opt.value = String(item.id);
    sel.append(opt);
  });
  if (appState.activeResumeId) sel.value = String(appState.activeResumeId);
  renderDashboardResumes();
}

function renderDashboardResumes() {
  const list = $('dashResumesList');
  list.replaceChildren();
  if (!appState.resumes.length) {
    list.textContent = 'No resumes saved to your account yet. Click "Save to Account" in the builder.';
    return;
  }
  appState.resumes.forEach(item => {
    const row = el('div', null, 'entry-box');
    row.style.display = 'flex';
    row.style.justifyContent = 'space-between';
    row.style.alignItems = 'center';
    row.style.gap = '8px';
    row.style.flexWrap = 'wrap';

    const info = el('div');
    info.append(el('strong', item.title || item.name || 'Untitled Resume'));
    info.append(el('div', `${getTplMeta(item.template).name} • Updated ${new Date(item.updated_at).toLocaleDateString()}`));
    info.lastChild.style.fontSize = '11px';
    info.lastChild.style.color = '#64748b';

    const btns = el('div');
    btns.style.display = 'flex';
    btns.style.gap = '6px';
    const editBtn = el('button', 'Edit', 'btn sm primary');
    editBtn.onclick = () => {
      appState.activeResumeId = item.id;
      appState.resume = normalizeClientResume(item.data);
      rebuildBuilderForms();
      updatePreviewAndSave();
      switchView('builder');
      toast('Loaded saved resume');
    };
    const dupBtn = el('button', 'Duplicate', 'btn sm');
    dupBtn.onclick = async () => {
      try {
        await apiFetch(`/api/resumes/${item.id}/duplicate`, { method: 'POST', body: '{}' });
        await loadResumesList();
        toast('Resume duplicated');
      } catch (err) { toast(err.message); }
    };
    const delBtn = el('button', 'Delete', 'btn sm danger-btn');
    delBtn.onclick = async () => {
      if (!confirm('Delete this saved resume from your account?')) return;
      try {
        await apiFetch(`/api/resumes/${item.id}`, { method: 'DELETE' });
        if (appState.activeResumeId === item.id) appState.activeResumeId = null;
        await loadResumesList();
        toast('Saved resume deleted');
      } catch (err) { toast(err.message); }
    };
    btns.append(editBtn, dupBtn, delBtn);
    row.append(info, btns);
    list.append(row);
  });
}

async function loadOrdersDashboard() {
  const data = await apiFetch('/api/orders');
  appState.ordersData = data;
  const tbody = $('dashOrdersBody');
  tbody.replaceChildren();

  if (!data.orders.length) {
    const tr = el('tr');
    const td = el('td', 'No orders created yet.');
    td.colSpan = 6;
    tr.append(td);
    tbody.append(tr);
  } else {
    for (const o of data.orders) {
      const sub = data.submissions.find(s => s.order_id === o.id);
      const tr = el('tr');
      tr.append(el('td', o.order_code));
      tr.append(el('td', o.package_name));
      tr.append(el('td', `₹${o.amount_inr}`));
      const utrTd = el('td', sub ? sub.utr_number : '—');
      if (sub?.rejection_reason) {
        const rej = el('div', `Rejected: ${sub.rejection_reason}`);
        rej.style.fontSize = '11px';
        rej.style.color = '#b91c1c';
        utrTd.append(rej);
      }
      tr.append(utrTd);

      const stTd = el('td');
      const cls = o.status === 'Approved' ? 'status-approved'
        : o.status === 'Pending Verification' ? 'status-pending'
          : o.status === 'Rejected' ? 'status-rejected'
            : o.status === 'Awaiting Payment' ? 'status-awaiting' : 'status-cancelled';
      stTd.append(el('span', o.status, `badge ${cls}`));
      tr.append(stTd);

      const actTd = el('td');
      actTd.style.display = 'flex';
      actTd.style.gap = '6px';
      actTd.style.flexWrap = 'wrap';
      if (o.status === 'Awaiting Payment' || o.status === 'Rejected') {
        const payBtn = el('button', o.status === 'Rejected' ? 'Correct UTR' : 'Submit UTR', 'btn sm primary');
        payBtn.onclick = () => { switchView('pricing'); openCheckoutForOrder(o); };
        actTd.append(payBtn);
        const canBtn = el('button', 'Cancel', 'btn sm');
        canBtn.onclick = async () => {
          try {
            await apiFetch(`/api/orders/${o.order_code}/cancel`, { method: 'POST', body: '{}' });
            await loadOrdersDashboard();
          } catch (err) { toast(err.message); }
        };
        actTd.append(canBtn);
      } else {
        const refBtn = el('button', 'Refresh', 'btn sm');
        refBtn.onclick = async () => {
          try {
            await apiFetch(`/api/orders/${o.order_code}/status`);
            await refreshUserState();
            await loadOrdersDashboard();
            toast('Status refreshed');
          } catch (err) { toast(err.message); }
        };
        actTd.append(refBtn);
      }
      tr.append(actTd);
      tbody.append(tr);
    }
  }

  // Service requests
  const svcDiv = $('dashServicesList');
  svcDiv.replaceChildren();
  if (!data.serviceRequests.length) {
    svcDiv.textContent = 'No personalised service requests yet. Approved service packages (₹99–₹299) appear here.';
    return;
  }
  for (const sr of data.serviceRequests) {
    const order = data.orders.find(o => o.id === sr.order_id);
    const delivs = data.deliveries.filter(d => d.service_request_id === sr.id);
    const box = el('div', null, 'entry-box');
    const head = el('div', null, 'card-head');
    head.append(el('strong', `${order?.package_name || sr.package_id} (${order?.order_code || ''})`), el('span', sr.status, 'badge status-pending'));
    box.append(head);

    if (sr.admin_notes) {
      box.append(el('p', `Administrator Notes: ${sr.admin_notes}`));
    }

    // Requirements form
    const reqForm = el('form');
    reqForm.style.marginTop = '8px';
    const roleInp = el('input');
    roleInp.placeholder = 'Target Role (e.g. Backend Engineer)';
    roleInp.value = sr.requirements?.targetRole || '';
    const notesTa = el('textarea');
    notesTa.placeholder = 'Specific instructions, LinkedIn URL, or goals for this service...';
    notesTa.value = sr.requirements?.notes || '';
    const saveReqBtn = el('button', 'Save Service Requirements', 'btn sm primary');
    saveReqBtn.type = 'submit';
    reqForm.onsubmit = async e => {
      e.preventDefault();
      try {
        await apiFetch(`/api/services/${order.order_code}/requirements`, {
          method: 'POST',
          body: JSON.stringify({ targetRole: roleInp.value, notes: notesTa.value, resumeId: appState.activeResumeId })
        });
        toast('Service requirements saved');
        await loadOrdersDashboard();
      } catch (err) { toast(err.message); }
    };
    reqForm.append(roleInp, notesTa, saveReqBtn);
    box.append(reqForm);

    if (delivs.length) {
      const delTitle = el('h4', 'Completed Deliverables');
      delTitle.style.margin = '12px 0 6px';
      box.append(delTitle);
      delivs.forEach(d => {
        const dRow = el('div');
        dRow.style.display = 'flex';
        dRow.style.gap = '10px';
        dRow.style.alignItems = 'center';
        dRow.style.marginBottom = '6px';
        const dlLink = el('a', `Download ${d.file_name} (${Math.round(d.file_size / 1024)} KB)`, 'btn sm primary');
        dlLink.href = `/api/services/deliveries/${d.id}/download`;
        dRow.append(dlLink);
        if (d.delivery_note) dRow.append(el('span', d.delivery_note));
        box.append(dRow);
      });
    }

    if (sr.status === 'Completed' && sr.revision_count < sr.max_revisions) {
      const revBtn = el('button', `Request Revision (${sr.max_revisions - sr.revision_count} left)`, 'btn sm');
      revBtn.style.marginTop = '8px';
      revBtn.onclick = async () => {
        const notes = prompt('Describe the revision changes you need:');
        if (!notes) return;
        try {
          await apiFetch(`/api/services/${order.order_code}/revision`, {
            method: 'POST',
            body: JSON.stringify({ notes })
          });
          toast('Revision requested');
          await loadOrdersDashboard();
        } catch (err) { toast(err.message); }
      };
      box.append(revBtn);
    }

    svcDiv.append(box);
  }
}

// ---------------- AUTH & NAVIGATION ----------------
function switchView(viewName) {
  const views = ['builder', 'templates', 'tools', 'pricing', 'dashboard'];
  views.forEach(v => {
    const node = $(`view-${v}`);
    if (node) node.hidden = v !== viewName;
  });
  document.querySelectorAll('.nav-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.view === viewName);
  });
  $('mainNav').classList.remove('open');
  if (viewName === 'dashboard') loadOrdersDashboard().catch(() => {});
  if (viewName === 'templates') renderGallery();
}

function showAuthScreen(mode = 'login', message = '', isSuccess = false) {
  appState.user = null;
  appState.csrfToken = '';
  appState.hasPremiumTemplates = false;
  $('authView').hidden = false;
  $('appShell').hidden = true;
  $('mainNav').hidden = true;
  $('headerUserActions').hidden = true;

  const isReg = mode === 'register';
  $('loginForm').hidden = isReg;
  $('registerForm').hidden = !isReg;
  $('tabLoginBtn').classList.toggle('active', !isReg);
  $('tabRegisterBtn').classList.toggle('active', isReg);

  const msgBox = $('authMessage');
  if (message) {
    msgBox.textContent = message;
    msgBox.className = `alert ${isSuccess ? 'success' : 'error'}`;
    msgBox.hidden = false;
  } else {
    msgBox.hidden = true;
  }
}

async function enterAuthenticatedWorkspace(meData) {
  appState.user = meData.user;
  appState.csrfToken = meData.csrfToken || '';
  appState.hasPremiumTemplates = Boolean(meData.hasPremiumTemplates);

  $('authView').hidden = true;
  $('appShell').hidden = false;
  $('mainNav').hidden = false;
  $('headerUserActions').hidden = false;

  $('headerUserName').textContent = appState.user.name || appState.user.email;
  $('headerEntitlementBadge').textContent = appState.hasPremiumTemplates ? 'Premium Unlocked ★' : 'Free Plan';
  $('headerEntitlementBadge').className = `badge ${appState.hasPremiumTemplates ? 'premium' : 'free'}`;
  $('dashName').textContent = appState.user.name || '—';
  $('dashEmail').textContent = appState.user.email;
  $('dashPremiumStatus').textContent = appState.hasPremiumTemplates ? 'Unlocked (Verified)' : 'Free Plan Only';

  try {
    const savedLocal = localStorage.getItem(storageKey());
    if (savedLocal) appState.resume = normalizeClientResume(JSON.parse(savedLocal));
  } catch {}

  populateTemplateControls();
  renderPricing();
  rebuildBuilderForms();
  updatePreviewAndSave();
  await loadResumesList().catch(() => {});
  await loadOrdersDashboard().catch(() => {});
}

async function refreshUserState() {
  const me = await apiFetch('/api/me');
  appState.user = me.user;
  appState.csrfToken = me.csrfToken;
  appState.hasPremiumTemplates = Boolean(me.hasPremiumTemplates);
  $('headerEntitlementBadge').textContent = appState.hasPremiumTemplates ? 'Premium Unlocked ★' : 'Free Plan';
  $('headerEntitlementBadge').className = `badge ${appState.hasPremiumTemplates ? 'premium' : 'free'}`;
  $('dashPremiumStatus').textContent = appState.hasPremiumTemplates ? 'Unlocked (Verified)' : 'Free Plan Only';
  populateTemplateControls();
  renderPaper($('paper'), appState.resume);
}

// ---------------- LEGAL POLICIES ----------------
function openPolicy(key) {
  const support = appState.config?.supportEmail
    ? `Contact email: ${appState.config.supportEmail}`
    : 'Support contact inbox is currently being configured by the administrator.';
  const policies = {
    privacy: ['Privacy Policy', 'ResumeForge collects only the information you provide during registration (name, email, hashed password) and the resume or order details you choose to save. Passwords are stored using cryptographic scrypt hashes (never plaintext). Your private resumes and service deliverables are stored in Neon PostgreSQL and never published on public URLs.'],
    terms: ['Terms & Conditions', 'ResumeForge provides resume-building software and optional manual career services. You are solely responsible for the accuracy of your resume claims, qualifications, and employment history. Rule-based ATS estimates do not guarantee interviews or employer ATS outcomes.'],
    refund: ['Refund Policy', 'Free services carry no charge. For paid packages, refunds are reviewed manually via support before work begins or digital access is substantially used. Once a payment is marked Refunded by the administrator, associated premium template entitlements are revoked immediately for future exports.'],
    cancellation: ['Cancellation Policy', 'Orders in "Awaiting Payment" or "Rejected" state may be cancelled by the customer from the Customer Dashboard before verification. Completed manual services cannot be cancelled retroactively.'],
    payment: ['Manual Payment Verification Policy', 'Payments are accepted only via the official UPI QR displayed inside authenticated checkout. Submitting a UTR / transaction reference does NOT grant instant access or confirm payment. Paid features unlock strictly after the administrator verifies receipt of funds in the bank/UPI account.'],
    delivery: ['Service Delivery Policy', 'Premium Resume (₹49) unlocks digital template access automatically upon administrator payment approval. Personalised services (₹99–₹299) are fulfilled manually by the administrator and delivered privately to your Customer Dashboard. No fixed turnaround time is guaranteed unless explicitly confirmed by support.'],
    support: ['Contact Us & Customer Support', `${support}\n\nWhen contacting support regarding a payment or service order, include your registered email address and Order ID (e.g. RF-...). Never share your banking passwords, OTP, or UPI PIN with anyone.`]
  };
  const [title, body] = policies[key] || ['Policy', ''];
  $('policyTitle').textContent = title;
  $('policyBody').textContent = body;
  $('policyBody').style.whiteSpace = 'pre-wrap';
  $('policyDialog').showModal();
}

// ---------------- EVENT BINDINGS ----------------
function bindEvents() {
  $('mobileNavBtn').onclick = () => $('mainNav').classList.toggle('open');
  document.querySelectorAll('.nav-btn').forEach(btn => {
    btn.onclick = () => switchView(btn.dataset.view);
  });

  document.querySelectorAll('[data-toggle]').forEach(btn => {
    btn.onclick = () => {
      const inp = $(btn.dataset.toggle);
      const show = inp.type === 'password';
      inp.type = show ? 'text' : 'password';
      btn.textContent = show ? 'Hide' : 'Show';
    };
  });

  $('tabLoginBtn').onclick = () => showAuthScreen('login');
  $('tabRegisterBtn').onclick = () => showAuthScreen('register');
  $('regTermsLink').onclick = e => { e.preventDefault(); openPolicy('terms'); };
  $('regPrivacyLink').onclick = e => { e.preventDefault(); openPolicy('privacy'); };

  $('registerForm').onsubmit = async e => {
    e.preventDefault();
    const pw = $('regPassword').value;
    const cpw = $('regConfirmPassword').value;
    if (pw !== cpw) {
      return showAuthScreen('register', 'Password and Confirm Password do not match.');
    }
    if (!$('regAcceptPolicies').checked) {
      return showAuthScreen('register', 'Please accept the Terms & Conditions and Privacy Policy.');
    }
    try {
      const res = await apiFetch('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          name: $('regName').value,
          email: $('regEmail').value,
          password: pw,
          confirmPassword: cpw,
          acceptedTerms: true,
          acceptedPrivacy: true
        })
      });
      $('loginEmail').value = $('regEmail').value;
      $('loginPassword').value = '';
      $('registerForm').reset();
      showAuthScreen('login', res.message || 'Account created! Please log in manually.', true);
    } catch (err) {
      showAuthScreen('register', err.message);
    }
  };

  $('loginForm').onsubmit = async e => {
    e.preventDefault();
    try {
      const data = await apiFetch('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          email: $('loginEmail').value,
          password: $('loginPassword').value
        })
      });
      await enterAuthenticatedWorkspace(data);
      toast('Welcome back!');
    } catch (err) {
      showAuthScreen('login', err.message);
    }
  };

  const doLogout = async () => {
    await apiFetch('/api/auth/logout', { method: 'POST', body: '{}' }).catch(() => {});
    showAuthScreen('login', 'You have logged out securely.', true);
  };
  $('headerLogoutBtn').onclick = doLogout;
  $('dashLogoutBtn').onclick = doLogout;

  // Editor content tabs
  document.querySelectorAll('[data-edtab]').forEach(btn => {
    btn.onclick = () => {
      document.querySelectorAll('[data-edtab]').forEach(b => b.classList.toggle('active', b === btn));
      const isContent = btn.dataset.edtab === 'content';
      $('editorContentPane').hidden = !isContent;
      $('editorDesignPane').hidden = isContent;
    };
  });

  // Personal & text inputs
  document.addEventListener('input', e => {
    const k = e.target.dataset?.rfield;
    if (k && Object.hasOwn(appState.resume, k)) {
      appState.resume[k] = e.target.value;
      updatePreviewAndSave();
    }
  });
  $('resumeTitleInput').oninput = e => {
    appState.resume.title = e.target.value;
    saveDraftLocally();
  };

  // Inline formatting buttons
  document.querySelectorAll('[data-fmt]').forEach(btn => {
    btn.onclick = () => {
      const field = btn.dataset.fmt;
      const ta = document.querySelector(`textarea[data-rfield="${field}"]`);
      if (!ta) return;
      const start = ta.selectionStart || 0;
      const end = ta.selectionEnd || 0;
      const val = ta.value;
      if (btn.dataset.bullet) {
        const insert = (start > 0 && val[start - 1] !== '\n' ? '\n' : '') + '• ';
        ta.value = val.slice(0, start) + insert + val.slice(end);
      } else {
        const w = btn.dataset.wrap;
        const selected = val.slice(start, end) || 'text';
        ta.value = val.slice(0, start) + w + selected + w + val.slice(end);
      }
      appState.resume[field] = ta.value;
      updatePreviewAndSave();
    };
  });

  // Photo upload & removal
  $('photoUploadInput').onchange = e => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg'].includes(file.type)) {
      e.target.value = '';
      return toast('Only PNG or JPEG photos are allowed.');
    }
    if (file.size > 450 * 1024) {
      e.target.value = '';
      return toast('Photo must be under 450 KB.');
    }
    const reader = new FileReader();
    reader.onload = () => {
      appState.resume.photo = String(reader.result || '');
      rebuildBuilderForms();
      updatePreviewAndSave();
      toast('Profile photo added');
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };
  $('removePhotoBtn').onclick = () => {
    appState.resume.photo = '';
    rebuildBuilderForms();
    updatePreviewAndSave();
    toast('Profile photo removed');
  };

  $('addCustomSecBtn').onclick = () => {
    appState.resume.customSections.push({ id: `custom_${Date.now()}`, title: 'Additional Section', content: '' });
    rebuildBuilderForms();
    updatePreviewAndSave();
  };

  // Design controls
  const bindDesign = (id, prop, isNum = false) => {
    $(id).oninput = e => {
      const val = isNum ? Number(e.target.value) : e.target.value;
      appState.resume.design[prop] = val;
      if (prop === 'accentColor') appState.resume.accent = val;
      const valLabel = $(`${id}Val`);
      if (valLabel) valLabel.textContent = String(val);
      updatePreviewAndSave();
    };
  };
  bindDesign('dFontFamily', 'fontFamily');
  bindDesign('dDateFormat', 'dateFormat');
  bindDesign('dFontSize', 'fontSize', true);
  bindDesign('dHeadingSize', 'headingSize', true);
  bindDesign('dTextColor', 'textColor');
  bindDesign('dAccentColor', 'accentColor');
  bindDesign('dLineSpacing', 'lineSpacing', true);
  bindDesign('dSectionSpacing', 'sectionSpacing', true);
  bindDesign('dPageMargin', 'pageMargin', true);

  $('resetDesignBtn').onclick = () => {
    appState.resume.design = { ...DEFAULT_DESIGN, sectionOrder: [...DEFAULT_ORDER], hiddenSections: [] };
    appState.resume.accent = DEFAULT_DESIGN.accentColor;
    rebuildBuilderForms();
    updatePreviewAndSave();
    toast('Design settings reset');
  };

  $('previewTemplateSelect').onchange = e => selectTemplate(e.target.value);
  $('unlockFromOverlayBtn').onclick = () => switchView('pricing');
  $('switchFreeOverlayBtn').onclick = () => selectTemplate('classic');

  // Resume management
  $('activeResumeSelect').onchange = e => {
    const id = Number(e.target.value);
    if (!id) {
      appState.activeResumeId = null;
      return;
    }
    const found = appState.resumes.find(r => r.id === id);
    if (found) {
      appState.activeResumeId = found.id;
      appState.resume = normalizeClientResume(found.data);
      rebuildBuilderForms();
      updatePreviewAndSave();
      toast('Switched active resume');
    }
  };

  $('saveResumeBtn').onclick = async () => {
    try {
      const data = await apiFetch('/api/resumes', {
        method: 'POST',
        body: JSON.stringify({
          id: appState.activeResumeId,
          title: $('resumeTitleInput').value || appState.resume.name || 'My Resume',
          resume: appState.resume
        })
      });
      appState.activeResumeId = data.resume.id;
      $('saveStatusText').textContent = 'Saved to PostgreSQL account';
      await loadResumesList();
      toast('Resume saved to your account');
    } catch (err) {
      toast(err.message);
    }
  };

  $('newResumeBtn').onclick = () => {
    appState.activeResumeId = null;
    appState.resume = blankResume();
    rebuildBuilderForms();
    updatePreviewAndSave();
    toast('Started a blank resume');
  };

  $('dupResumeBtn').onclick = async () => {
    if (!appState.activeResumeId) return toast('Save the resume to your account first before duplicating.');
    try {
      const data = await apiFetch(`/api/resumes/${appState.activeResumeId}/duplicate`, { method: 'POST', body: '{}' });
      appState.activeResumeId = data.resume.id;
      appState.resume = normalizeClientResume(data.resume.data);
      await loadResumesList();
      rebuildBuilderForms();
      updatePreviewAndSave();
      toast('Resume duplicated');
    } catch (err) { toast(err.message); }
  };

  $('sampleBtn').onclick = () => {
    if (appState.resume.name && !confirm('Replace current resume fields with sample data?')) return;
    appState.resume = normalizeClientResume({
      ...appState.resume,
      title: 'Sample Software Intern Resume',
      name: 'Aarav Sharma',
      role: 'Software Developer Intern',
      email: 'aarav.sharma@example.com',
      phone: '+91 98765 43210',
      location: 'New Delhi, India',
      linkedin: 'linkedin.com/in/aarav-sharma',
      github: 'github.com/aarav-demo',
      summary: 'Computer Science undergraduate with strong fundamentals in Java, Python, SQL, and responsive web development. Built academic projects with clean code and automated testing.',
      objective: 'Seeking a Software Developer Internship to contribute to full-stack engineering teams while strengthening production system design skills.',
      skills: 'Java, Python, JavaScript, Node.js, PostgreSQL, HTML, CSS, Git',
      softSkills: 'Problem Solving, Team Collaboration, Technical Documentation',
      education: [['B.Tech Computer Science', 'Delhi Technical Institute', '2023–2027', 'Data Structures, DBMS, Operating Systems', '8.7 CGPA']],
      internships: [['Web Engineering Intern', 'Campus Tech Lab', 'May 2025 – Jul 2025', '• Built responsive dashboard forms and REST API endpoints\n• Reduced client validation errors across 4 core modules']],
      projects: [['Student Task Tracker', 'Node.js, PostgreSQL, JavaScript', '2025', '• Developed multi-user assignment planner with real-time filtering']],
      certifications: 'AWS Academy Cloud Foundations (2025)',
      languages: 'English, Hindi'
    });
    rebuildBuilderForms();
    updatePreviewAndSave();
    toast('Sample resume loaded');
  };

  $('resetResumeBtn').onclick = () => {
    if (!confirm('Clear all entered fields in the current editor?')) return;
    appState.resume = blankResume();
    rebuildBuilderForms();
    updatePreviewAndSave();
    toast('Editor cleared');
  };

  $('exportJsonBtn').onclick = () => {
    const blob = new Blob([JSON.stringify(appState.resume, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = el('a');
    a.href = url;
    a.download = `${(appState.resume.title || 'resume').replace(/[^a-z0-9_-]+/gi, '-')}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('JSON backup exported');
  };

  $('importJsonBtn').onclick = () => $('importJsonFile').click();
  $('importJsonFile').onchange = async e => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      if (f.size > 1500000) throw new Error('File too large');
      const parsed = JSON.parse(await f.text());
      appState.resume = normalizeClientResume(parsed);
      rebuildBuilderForms();
      updatePreviewAndSave();
      toast('JSON backup restored');
    } catch {
      toast('Invalid resume JSON backup file.');
    } finally {
      e.target.value = '';
    }
  };

  // Print (100% isolated) & Server PDF Download
  $('printOnlyBtn').onclick = () => {
    if (isTemplateLocked(appState.resume.template)) {
      return toast('Premium templates cannot be printed until payment verification is approved.');
    }
    if (!appState.resume.name.trim()) {
      return toast('Enter your Full Name before printing.');
    }
    const root = $('printRoot');
    root.replaceChildren();
    const clone = $('paper').cloneNode(true);
    clone.removeAttribute('id');
    root.append(clone);
    window.print();
    setTimeout(() => root.replaceChildren(), 500);
  };

  $('downloadPdfBtn').onclick = async () => {
    if (!appState.resume.name.trim()) {
      return toast('Enter your Full Name before downloading PDF.');
    }
    if (isTemplateLocked(appState.resume.template)) {
      switchView('pricing');
      return toast('Unlock Premium Resume (₹49) to export premium templates.');
    }
    try {
      $('downloadPdfBtn').disabled = true;
      $('downloadPdfBtn').textContent = 'Generating PDF...';
      const blob = await apiFetch('/api/pdf/render', {
        method: 'POST',
        body: JSON.stringify({
          resumeId: appState.activeResumeId,
          template: appState.resume.template,
          resume: appState.resume
        })
      });
      const url = URL.createObjectURL(blob);
      const a = el('a');
      a.href = url;
      a.download = `${(appState.resume.name || 'resume').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${appState.resume.template}.pdf`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      toast('A4 PDF downloaded');
    } catch (err) {
      toast(err.message);
    } finally {
      $('downloadPdfBtn').disabled = false;
      $('downloadPdfBtn').textContent = 'Download A4 PDF';
    }
  };

  // Gallery filters & modal
  $('tplSearchInput').oninput = renderGallery;
  $('tplCategorySelect').onchange = renderGallery;
  $('tplTierSelect').onchange = renderGallery;
  $('closeTplModalBtn').onclick = () => $('templatePreviewDialog').close();
  $('tplModalUseBtn').onclick = () => {
    $('templatePreviewDialog').close();
    if (appState.modalTemplateId) selectTemplate(appState.modalTemplateId);
  };

  // Career Tools
  $('draftSummaryBtn').onclick = async () => {
    try {
      const d = await apiFetch('/api/tools/summary', { method: 'POST', body: JSON.stringify({ resume: appState.resume }) });
      appState.resume.summary = d.suggestion;
      rebuildBuilderForms();
      updatePreviewAndSave();
      toast('Summary drafted from your details');
    } catch (err) { toast(err.message); }
  };
  $('draftObjectiveBtn').onclick = async () => {
    try {
      const d = await apiFetch('/api/tools/objective', { method: 'POST', body: JSON.stringify({ resume: appState.resume }) });
      appState.resume.objective = d.objective;
      rebuildBuilderForms();
      updatePreviewAndSave();
      toast('Career objective drafted');
    } catch (err) { toast(err.message); }
  };
  $('runAtsBtn').onclick = async () => {
    try {
      const d = await apiFetch('/api/tools/ats-check', { method: 'POST', body: JSON.stringify({ resume: appState.resume }) });
      const out = $('atsOutput');
      out.replaceChildren(
        el('div', `${d.disclaimer}`, 'alert warn'),
        el('p', `Estimated Rule-Based Score: ${d.estimatedScore}% (${d.wordCount} words)`)
      );
      const ul = el('ul');
      d.checks.forEach(c => ul.append(el('li', `${c.passed ? '✓' : '✗'} ${c.label}${c.passed ? '' : ` — ${c.tip}`}`)));
      out.append(ul);
    } catch (err) { toast(err.message); }
  };
  $('runCompleteBtn').onclick = async () => {
    try {
      const d = await apiFetch('/api/tools/completeness', { method: 'POST', body: JSON.stringify({ resume: appState.resume }) });
      const out = $('completeOutput');
      out.replaceChildren(el('p', `Overall Completeness: ${d.percent}% (${d.completedCount}/${d.totalCount} sections)`));
      const ul = el('ul');
      d.sections.forEach(s => ul.append(el('li', `${s.complete ? '✓' : '○'} ${s.label}`)));
      out.append(ul);
    } catch (err) { toast(err.message); }
  };
  $('runKeywordsBtn').onclick = async () => {
    try {
      const d = await apiFetch('/api/tools/keywords', { method: 'POST', body: JSON.stringify({ resume: appState.resume, jobDescription: $('jdInput').value }) });
      const out = $('keywordsOutput');
      if (d.error) return (out.textContent = d.error);
      out.replaceChildren(
        el('div', d.disclaimer, 'alert info'),
        el('p', `Keyword Match Estimate: ${d.matchPercent}% (${d.matched.length}/${d.totalKeywordsChecked})`),
        el('p', `Matched: ${d.matched.join(', ') || 'None'}`),
        el('p', `Missing: ${d.missing.join(', ') || 'None'}`)
      );
    } catch (err) { toast(err.message); }
  };
  $('toolSummaryBtn').onclick = async () => {
    const d = await apiFetch('/api/tools/summary', { method: 'POST', body: JSON.stringify({ resume: appState.resume }) });
    $('summaryToolOutput').textContent = `${d.note}\n\n${d.suggestion}`;
  };
  $('toolObjectiveBtn').onclick = async () => {
    const d = await apiFetch('/api/tools/objective', { method: 'POST', body: JSON.stringify({ resume: appState.resume, targetCompany: $('toolTargetCompany').value }) });
    $('summaryToolOutput').textContent = `${d.note}\n\n${d.objective}`;
  };
  $('toolCoverBtn').onclick = async () => {
    const d = await apiFetch('/api/tools/cover-letter', {
      method: 'POST',
      body: JSON.stringify({ resume: appState.resume, company: $('clCompany').value, targetRole: $('clRole').value, hiringManager: $('clManager').value })
    });
    $('clOutput').value = d.coverLetter;
  };
  $('toolHeadlineBtn').onclick = async () => {
    const d = await apiFetch('/api/tools/linkedin-headlines', { method: 'POST', body: JSON.stringify({ resume: appState.resume }) });
    const out = $('headlineOutput');
    out.replaceChildren(el('p', d.note));
    const ul = el('ul');
    d.headlines.forEach(h => ul.append(el('li', h)));
    out.append(ul);
  };

  // Checkout UTR Submission
  $('coCloseBtn').onclick = () => ($('checkoutPanel').hidden = true);
  $('utrSubmitForm').onsubmit = async e => {
    e.preventDefault();
    if (!appState.activeOrder) return;
    const box = $('coSubmitResult');
    try {
      const res = await apiFetch(`/api/orders/${appState.activeOrder.order_code}/submit-utr`, {
        method: 'POST',
        body: JSON.stringify({
          utrNumber: $('coUtrInput').value,
          payerNote: $('coPayerNote').value
        })
      });
      box.textContent = res.message;
      box.className = 'alert success';
      box.hidden = false;
      await loadOrdersDashboard();
      toast('UTR submitted for manual verification');
    } catch (err) {
      box.textContent = err.message;
      box.className = 'alert error';
      box.hidden = false;
    }
  };

  // Dashboard Actions
  $('dashCreateResumeBtn').onclick = () => {
    $('newResumeBtn').click();
    switchView('builder');
  };
  $('dashRefreshAllBtn').onclick = async () => {
    try {
      await refreshUserState();
      await loadOrdersDashboard();
      toast('Dashboard refreshed');
    } catch (err) { toast(err.message); }
  };
  $('dashDeleteAccBtn').onclick = () => {
    $('delAccErr').hidden = true;
    $('delAccPassword').value = '';
    $('deleteAccountDialog').showModal();
  };
  $('cancelDelAccBtn').onclick = () => $('deleteAccountDialog').close();
  $('confirmDelAccBtn').onclick = async () => {
    try {
      await apiFetch('/api/account/delete', {
        method: 'POST',
        body: JSON.stringify({ password: $('delAccPassword').value })
      });
      $('deleteAccountDialog').close();
      showAuthScreen('login', 'Your account has been permanently deleted.', true);
    } catch (err) {
      $('delAccErr').textContent = err.message;
      $('delAccErr').hidden = false;
    }
  };

  // Policies
  document.querySelectorAll('[data-policy]').forEach(btn => {
    btn.onclick = () => openPolicy(btn.dataset.policy);
  });
  $('closePolicyBtn').onclick = () => $('policyDialog').close();
}

// ---------------- BOOTSTRAP ----------------
async function bootstrap() {
  buildPersonalGrid();
  bindEvents();

  const coldTimer = setTimeout(() => {
    $('coldStartBar').hidden = false;
  }, 1200);

  try {
    appState.config = await apiFetch('/config');
    $('dashSupportInfo').textContent = appState.config.supportEmail
      ? `Support Email: ${appState.config.supportEmail}`
      : 'Support email is not configured yet.';

    const tipsList = $('writingTipsList');
    tipsList.replaceChildren();
    (appState.config.tips || []).forEach(t => {
      const li = el('li');
      li.append(el('strong', `${t.title}: `), document.createTextNode(t.body));
      tipsList.append(li);
    });

    try {
      const me = await apiFetch('/api/me');
      await enterAuthenticatedWorkspace(me);
    } catch {
      showAuthScreen('login');
    }
  } catch {
    showAuthScreen('login', 'Unable to connect to server. Please refresh in a few seconds.');
  } finally {
    clearTimeout(coldTimer);
    $('coldStartBar').hidden = true;
  }
}

bootstrap();

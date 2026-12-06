export const DEFAULT_SECTION_ORDER = [
  'summary',
  'objective',
  'education',
  'skills',
  'softSkills',
  'experience',
  'internships',
  'projects',
  'certifications',
  'achievements',
  'languages',
  'interests',
  'customSections'
];

export const DEFAULT_DESIGN = Object.freeze({
  fontFamily: 'sans',
  fontSize: 10.5,
  headingSize: 12.5,
  textColor: '#1f2937',
  accentColor: '#254d83',
  lineSpacing: 1.4,
  sectionSpacing: 14,
  pageMargin: 14,
  dateFormat: 'original',
  sectionOrder: [...DEFAULT_SECTION_ORDER],
  hiddenSections: []
});

export const TEMPLATES = [
  // FREE TEMPLATES (6: 3 preserved original + 3 new free)
  {
    id: 'classic',
    name: 'ATS Classic',
    tier: 'free',
    category: 'ATS Friendly',
    layout: 'single',
    headerStyle: 'centered-rule',
    description: 'Traditional single-column ATS-optimized resume with crisp uppercase rules and clear chronology.',
    defaultAccent: '#1e3a5f',
    defaultFont: 'sans'
  },
  {
    id: 'minimal',
    name: 'Minimal',
    tier: 'free',
    category: 'Minimalist',
    layout: 'single',
    headerStyle: 'editorial-clean',
    description: 'Generous whitespace, serif display name and borderless headings for clean readability.',
    defaultAccent: '#334155',
    defaultFont: 'serif'
  },
  {
    id: 'modern',
    name: 'Modern',
    tier: 'free',
    category: 'Modern',
    layout: 'single',
    headerStyle: 'banner',
    description: 'Full-width accent header banner paired with a clean single-column layout (preserved free).',
    defaultAccent: '#254d83',
    defaultFont: 'sans'
  },
  {
    id: 'professional',
    name: 'Professional',
    tier: 'free',
    category: 'Business',
    layout: 'single',
    headerStyle: 'split-contact',
    description: 'Split masthead with contact stack on the right, shaded section bars and structured skill tags.',
    defaultAccent: '#1d4ed8',
    defaultFont: 'sans'
  },
  {
    id: 'fresher',
    name: 'Student Fresher',
    tier: 'free',
    category: 'Student & Entry',
    layout: 'single',
    headerStyle: 'academic-top',
    preferredOrder: ['objective', 'education', 'skills', 'projects', 'internships', 'certifications', 'achievements', 'experience', 'summary', 'softSkills', 'languages', 'interests', 'customSections'],
    description: 'Education-first hierarchy highlighting CGPA/Percentage, career objective, projects and internships.',
    defaultAccent: '#0f766e',
    defaultFont: 'sans'
  },
  {
    id: 'technical',
    name: 'Technical Basic',
    tier: 'free',
    category: 'Engineering',
    layout: 'single',
    headerStyle: 'mono-tag',
    preferredOrder: ['summary', 'skills', 'projects', 'experience', 'internships', 'education', 'certifications', 'achievements', 'softSkills', 'objective', 'languages', 'interests', 'customSections'],
    description: 'Engineering-focused single-column resume highlighting technical skills, GitHub links and projects.',
    defaultAccent: '#0f172a',
    defaultFont: 'mono'
  },

  // PREMIUM TEMPLATES (10)
  {
    id: 'modern-pro',
    name: 'Modern Professional',
    tier: 'premium',
    category: 'Modern',
    layout: 'two-column-left',
    headerStyle: 'left-bar',
    sidebarSections: ['skills', 'softSkills', 'languages', 'certifications', 'interests'],
    description: 'Asymmetric two-column layout with tinted left sidebar, profile photo support and crisp experience flow.',
    defaultAccent: '#2563eb',
    defaultFont: 'sans'
  },
  {
    id: 'executive',
    name: 'Executive',
    tier: 'premium',
    category: 'Leadership',
    layout: 'single',
    headerStyle: 'double-rule',
    description: 'Board-ready serif typography, double horizontal rules and executive summary callout box.',
    defaultAccent: '#1e293b',
    defaultFont: 'serif'
  },
  {
    id: 'elegant',
    name: 'Elegant',
    tier: 'premium',
    category: 'Editorial',
    layout: 'single',
    headerStyle: 'monogram-center',
    description: 'Refined centered monogram badge, italic title treatment and subtle hairline dividers.',
    defaultAccent: '#7c2d12',
    defaultFont: 'serif'
  },
  {
    id: 'corporate',
    name: 'Corporate',
    tier: 'premium',
    category: 'Business',
    layout: 'banner-two-col',
    headerStyle: 'dark-banner',
    sidebarSections: ['education', 'skills', 'softSkills', 'languages', 'certifications'],
    description: 'Executive slate header banner over a structured 34/66 corporate two-column grid.',
    defaultAccent: '#1e3a8a',
    defaultFont: 'sans'
  },
  {
    id: 'creative',
    name: 'Creative',
    tier: 'premium',
    category: 'Design & Creative',
    layout: 'sidebar-colored',
    headerStyle: 'sidebar-brand',
    sidebarSections: ['summary', 'skills', 'softSkills', 'languages', 'interests'],
    description: 'Full-height accent left rail with high-contrast sidebar typography and timeline main column.',
    defaultAccent: '#4f46e5',
    defaultFont: 'sans'
  },
  {
    id: 'developer',
    name: 'Software Developer',
    tier: 'premium',
    category: 'Engineering',
    layout: 'two-column-right',
    headerStyle: 'terminal',
    sidebarSections: ['skills', 'certifications', 'education', 'languages'],
    preferredOrder: ['summary', 'experience', 'projects', 'internships', 'skills', 'education', 'certifications', 'achievements', 'softSkills', 'objective', 'languages', 'interests', 'customSections'],
    description: 'Code-inspired header strip, GitHub/Portfolio emphasis, skill matrix and project-centric layout.',
    defaultAccent: '#0369a1',
    defaultFont: 'mono'
  },
  {
    id: 'internship',
    name: 'Internship',
    tier: 'premium',
    category: 'Student & Entry',
    layout: 'two-column-left',
    headerStyle: 'split-pill',
    sidebarSections: ['education', 'skills', 'softSkills', 'languages', 'interests'],
    preferredOrder: ['objective', 'education', 'projects', 'internships', 'skills', 'achievements', 'certifications', 'experience', 'summary', 'softSkills', 'languages', 'interests', 'customSections'],
    description: 'High-impact student & internship layout spotlighting coursework, CGPA, projects and campus roles.',
    defaultAccent: '#0d9488',
    defaultFont: 'sans'
  },
  {
    id: 'academic',
    name: 'Academic',
    tier: 'premium',
    category: 'Academic & Research',
    layout: 'single',
    headerStyle: 'scholar-rule',
    preferredOrder: ['summary', 'objective', 'education', 'projects', 'experience', 'internships', 'certifications', 'achievements', 'skills', 'languages', 'interests', 'softSkills', 'customSections'],
    description: 'Scholarly CV format built for research projects, degrees, certifications, publications and fellowships.',
    defaultAccent: '#3730a3',
    defaultFont: 'serif'
  },
  {
    id: 'two-column',
    name: 'Two Column',
    tier: 'premium',
    category: 'Modern',
    layout: 'two-column-left',
    headerStyle: 'top-split-card',
    sidebarSections: ['skills', 'softSkills', 'education', 'languages', 'certifications'],
    description: 'Balanced 35/65 split with shaded skill chips, clean vertical divider and scannable experience cards.',
    defaultAccent: '#155e75',
    defaultFont: 'sans'
  },
  {
    id: 'elite',
    name: 'Premium Elite',
    tier: 'premium',
    category: 'Leadership',
    layout: 'banner-two-col',
    headerStyle: 'gold-stripe',
    sidebarSections: ['skills', 'softSkills', 'certifications', 'achievements', 'languages'],
    description: 'Flagship executive template with top accent bar, split masthead, highlighted summaries and two-column flow.',
    defaultAccent: '#991b1b',
    defaultFont: 'serif'
  }
];

export const TEMPLATE_MAP = new Map(TEMPLATES.map(t => [t.id, t]));

export function getTemplate(id) {
  return TEMPLATE_MAP.get(id) || TEMPLATE_MAP.get('classic');
}

export function isPremiumTemplate(id) {
  return getTemplate(id).tier === 'premium';
}

export function publicTemplateCatalog() {
  return TEMPLATES.map(t => ({
    id: t.id,
    name: t.name,
    tier: t.tier,
    category: t.category,
    layout: t.layout,
    description: t.description,
    defaultAccent: t.defaultAccent,
    defaultFont: t.defaultFont
  }));
}

export function normalizeResumeData(raw) {
  const safeStr = (v, max = 5000) => (typeof v === 'string' ? v.slice(0, max) : '');
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};

  const normRows = (arr, cols = 4) => {
    if (!Array.isArray(arr)) return [];
    return arr.slice(0, 30).map(item => {
      if (Array.isArray(item)) {
        return Array.from({ length: cols }, (_, i) => safeStr(item[i], 4000));
      }
      if (item && typeof item === 'object') {
        return [
          safeStr(item.title || item.role || item.degree || item.name || '', 500),
          safeStr(item.org || item.institution || item.tech || '', 500),
          safeStr(item.dates || item.date || '', 200),
          safeStr(item.details || item.description || '', 4000),
          safeStr(item.score || item.cgpa || '', 120)
        ].slice(0, cols);
      }
      return Array(cols).fill('');
    });
  };

  const normCustom = arr => {
    if (!Array.isArray(arr)) return [];
    return arr.slice(0, 12).map((sec, idx) => ({
      id: safeStr(sec?.id || `custom_${idx + 1}`, 60),
      title: safeStr(sec?.title || 'Custom Section', 120),
      content: safeStr(sec?.content || '', 5000)
    }));
  };

  const d = src.design && typeof src.design === 'object' ? src.design : {};
  const clampNum = (v, min, max, fallback) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  };
  const validHex = (v, fb) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : fb);

  const templateId = TEMPLATE_MAP.has(src.template) ? src.template : 'classic';
  const accentColor = validHex(d.accentColor || src.accent, '#254d83');

  const rawOrder = Array.isArray(d.sectionOrder) ? d.sectionOrder.filter(k => DEFAULT_SECTION_ORDER.includes(k)) : [];
  const mergedOrder = [...new Set([...rawOrder, ...DEFAULT_SECTION_ORDER])];
  const hiddenSections = Array.isArray(d.hiddenSections)
    ? [...new Set(d.hiddenSections.filter(k => DEFAULT_SECTION_ORDER.includes(k)))]
    : [];

  let photo = '';
  if (typeof src.photo === 'string' && /^data:image\/(png|jpeg|jpg);base64,[A-Za-z0-9+/=]+$/.test(src.photo) && src.photo.length < 700000) {
    photo = src.photo;
  }

  return {
    title: safeStr(src.title || src.name || 'Untitled Resume', 120),
    name: safeStr(src.name, 200),
    role: safeStr(src.role, 200),
    email: safeStr(src.email, 254),
    phone: safeStr(src.phone, 60),
    location: safeStr(src.location, 200),
    github: safeStr(src.github, 300),
    linkedin: safeStr(src.linkedin, 300),
    portfolio: safeStr(src.portfolio, 300),
    links: safeStr(src.links, 500),
    photo,
    summary: safeStr(src.summary, 5000),
    objective: safeStr(src.objective, 5000),
    skills: safeStr(src.skills, 5000),
    softSkills: safeStr(src.softSkills, 3000),
    certifications: safeStr(src.certifications || src.extras, 5000),
    achievements: safeStr(src.achievements, 5000),
    languages: safeStr(src.languages, 1000),
    interests: safeStr(src.interests, 1000),
    template: templateId,
    accent: accentColor,
    education: normRows(src.education, 5),
    experience: normRows(src.experience, 4),
    internships: normRows(src.internships, 4),
    projects: normRows(src.projects, 4),
    customSections: normCustom(src.customSections),
    design: {
      fontFamily: ['sans', 'serif', 'mono', 'editorial'].includes(d.fontFamily) ? d.fontFamily : 'sans',
      fontSize: clampNum(d.fontSize, 8.5, 14, DEFAULT_DESIGN.fontSize),
      headingSize: clampNum(d.headingSize, 10, 20, DEFAULT_DESIGN.headingSize),
      textColor: validHex(d.textColor, DEFAULT_DESIGN.textColor),
      accentColor,
      lineSpacing: clampNum(d.lineSpacing, 1.15, 1.85, DEFAULT_DESIGN.lineSpacing),
      sectionSpacing: clampNum(d.sectionSpacing, 6, 28, DEFAULT_DESIGN.sectionSpacing),
      pageMargin: clampNum(d.pageMargin, 8, 25, DEFAULT_DESIGN.pageMargin),
      dateFormat: ['original', 'short', 'iso'].includes(d.dateFormat) ? d.dateFormat : 'original',
      sectionOrder: mergedOrder,
      hiddenSections
    }
  };
}

export function formatDateRange(raw, mode = 'original') {
  const s = String(raw || '').trim();
  if (!s || mode === 'original') return s;
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return s.replace(/\b(20\d{2}|19\d{2})[-/](0?[1-9]|1[0-2])\b/g, (_, y, m) => {
    const idx = Number(m) - 1;
    if (mode === 'short') return `${monthNames[idx]} ${y}`;
    if (mode === 'iso') return `${y}-${String(m).padStart(2, '0')}`;
    return `${y}-${m}`;
  });
}

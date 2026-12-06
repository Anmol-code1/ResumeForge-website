import { normalizeResumeData } from './templates.mjs';

const ACTION_VERBS = [
  'achieved', 'architected', 'automated', 'built', 'collaborated', 'created',
  'delivered', 'designed', 'developed', 'engineered', 'enhanced', 'established',
  'executed', 'implemented', 'improved', 'increased', 'launched', 'led',
  'managed', 'migrated', 'optimized', 'reduced', 'resolved', 'scaled',
  'streamlined', 'tested', 'trained'
];

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'your', 'will', 'have',
  'are', 'was', 'were', 'been', 'being', 'into', 'about', 'over', 'such', 'than',
  'then', 'them', 'they', 'their', 'what', 'when', 'where', 'which', 'while',
  'who', 'whom', 'whose', 'also', 'more', 'most', 'other', 'some', 'very',
  'can', 'could', 'should', 'would', 'may', 'might', 'must', 'shall', 'able',
  'using', 'used', 'work', 'working', 'team', 'experience', 'role', 'years',
  'year', 'strong', 'good', 'knowledge', 'skills', 'required', 'preferred',
  'responsibilities', 'requirements', 'candidate', 'company', 'looking', 'join'
]);

function resumeToPlainText(raw) {
  const r = normalizeResumeData(raw);
  const parts = [
    r.name, r.role, r.email, r.phone, r.location, r.github, r.linkedin, r.portfolio, r.links,
    r.summary, r.objective, r.skills, r.softSkills, r.certifications, r.achievements, r.languages, r.interests,
    ...r.education.flat(),
    ...r.experience.flat(),
    ...r.internships.flat(),
    ...r.projects.flat(),
    ...r.customSections.flatMap(s => [s.title, s.content])
  ];
  return parts.filter(Boolean).join(' ');
}

export function runAtsCheck(rawResume) {
  const r = normalizeResumeData(rawResume);
  const fullText = resumeToPlainText(r);
  const lower = fullText.toLowerCase();
  const words = fullText.trim() ? fullText.trim().split(/\s+/).length : 0;

  const checks = [];
  let earned = 0;
  let total = 0;

  const addCheck = (label, passed, points, tip) => {
    total += points;
    if (passed) earned += points;
    checks.push({ label, passed, points, earned: passed ? points : 0, tip });
  };

  addCheck('Full name & target role provided', Boolean(r.name.trim() && r.role.trim()), 10, 'Add both your full name and a clear target job title.');
  addCheck('Direct contact details (email + phone)', Boolean(r.email.trim() && r.phone.trim()), 10, 'Include a valid email address and phone number.');
  addCheck('Professional link (LinkedIn / GitHub / Portfolio)', Boolean((r.linkedin || r.github || r.portfolio || r.links).trim()), 5, 'Add at least one professional profile URL.');
  addCheck('Summary or Career Objective present (20+ words)', (r.summary + ' ' + r.objective).trim().split(/\s+/).filter(Boolean).length >= 18, 12, 'Write a concise 2–3 line summary or objective tailored to your target role.');
  addCheck('Technical skills listed (5+ skills)', r.skills.split(/[,\n]+/).map(s => s.trim()).filter(Boolean).length >= 5, 15, 'List 5 or more relevant technical skills separated by commas.');
  addCheck('Education section filled', r.education.some(row => row[0]?.trim() && row[1]?.trim()), 12, 'Add degree/course and institution in Education.');
  addCheck('Experience, Internships, or Projects included', [...r.experience, ...r.internships, ...r.projects].some(row => row[0]?.trim()), 16, 'Add at least one work experience, internship, or project entry.');

  const verbHits = ACTION_VERBS.filter(v => new RegExp(`\\b${v}\\b`, 'i').test(lower));
  addCheck('Action verbs used in descriptions (3+)', verbHits.length >= 3, 10, 'Start bullet points with strong action verbs such as Built, Improved, Designed, Automated.');

  const hasMetrics = /\b\d+(%|\+|x|ms|s|k|m|cr|lpa)?\b/i.test(
    [...r.experience, ...r.internships, ...r.projects].map(row => row[3] || '').join(' ')
  );
  addCheck('Quantifiable results or numbers in bullets', hasMetrics, 5, 'Where truthful, quantify impact (e.g., latency reduced by 25%, 3 modules delivered).');
  addCheck('Balanced resume length (120–750 words)', words >= 120 && words <= 750, 5, `Current word count is ${words}. Aim for 150–700 concise words.`);

  const score = total > 0 ? Math.round((earned / total) * 100) : 0;

  return {
    disclaimer: 'Rule-based estimate only: This heuristic checks structure, completeness, action verbs, and length. It is NOT an official employer ATS platform score and does not guarantee shortlisting.',
    estimatedScore: score,
    wordCount: words,
    actionVerbsFound: verbHits,
    checks
  };
}

export function runCompletenessCheck(rawResume) {
  const r = normalizeResumeData(rawResume);
  const sections = [
    { key: 'personal', label: 'Personal & Contact Details', complete: Boolean(r.name.trim() && r.role.trim() && r.email.trim() && r.phone.trim()) },
    { key: 'links', label: 'LinkedIn / GitHub / Portfolio', complete: Boolean((r.linkedin || r.github || r.portfolio || r.links).trim()) },
    { key: 'summaryOrObjective', label: 'Professional Summary or Career Objective', complete: Boolean(r.summary.trim() || r.objective.trim()) },
    { key: 'education', label: 'Education & Academic Score', complete: r.education.some(row => row[0]?.trim() && row[1]?.trim()) },
    { key: 'skills', label: 'Technical Skills', complete: Boolean(r.skills.trim()) },
    { key: 'experienceOrInternships', label: 'Work Experience or Internships', complete: [...r.experience, ...r.internships].some(row => row[0]?.trim()) },
    { key: 'projects', label: 'Projects', complete: r.projects.some(row => row[0]?.trim()) },
    { key: 'certificationsOrAchievements', label: 'Certifications or Achievements', complete: Boolean(r.certifications.trim() || r.achievements.trim()) },
    { key: 'languages', label: 'Languages', complete: Boolean(r.languages.trim()) }
  ];
  const completedCount = sections.filter(s => s.complete).length;
  return {
    completedCount,
    totalCount: sections.length,
    percent: Math.round((completedCount / sections.length) * 100),
    sections
  };
}

export function runKeywordComparison(rawResume, jobDescription) {
  const jd = String(jobDescription || '').trim();
  if (jd.length < 20) {
    return { error: 'Paste at least 20 characters of a job description to compare keywords.' };
  }
  const resumeText = resumeToPlainText(rawResume).toLowerCase();
  const tokens = jd
    .toLowerCase()
    .replace(/[^a-z0-9+#./\s-]/g, ' ')
    .split(/\s+/)
    .map(w => w.replace(/^[.-]+|[.-]+$/g, ''))
    .filter(w => w.length >= 2 && !STOP_WORDS.has(w) && !/^\d+$/.test(w));

  const freq = new Map();
  for (const t of tokens) {
    freq.set(t, (freq.get(t) || 0) + 1);
  }
  const keywords = [...freq.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 35)
    .map(([word]) => word);

  const matched = [];
  const missing = [];
  for (const kw of keywords) {
    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i');
    if (re.test(resumeText)) matched.push(kw);
    else missing.push(kw);
  }

  const matchPercent = keywords.length ? Math.round((matched.length / keywords.length) * 100) : 0;
  return {
    disclaimer: 'Rule-based keyword overlap estimate. Only add missing keywords if you genuinely possess those skills.',
    matchPercent,
    totalKeywordsChecked: keywords.length,
    matched,
    missing
  };
}

export function generateSummarySuggestion(rawResume) {
  const r = normalizeResumeData(rawResume);
  const role = r.role.trim();
  const edu = r.education.find(row => row[0]?.trim());
  const exp = r.experience.find(row => row[0]?.trim());
  const intern = r.internships.find(row => row[0]?.trim());
  const proj = r.projects.find(row => row[0]?.trim());
  const skillsList = r.skills.split(/[,\n]+/).map(s => s.trim()).filter(Boolean).slice(0, 6);

  const sentences = [];
  if (role && exp) {
    sentences.push(`${role} with experience as ${exp[0]}${exp[1] ? ` at ${exp[1]}` : ''}.`);
  } else if (role && intern) {
    sentences.push(`${role} with practical internship experience as ${intern[0]}${intern[1] ? ` at ${intern[1]}` : ''}.`);
  } else if (role) {
    sentences.push(`Motivated candidate targeting a ${role} position.`);
  }
  if (edu) {
    sentences.push(`Academic background in ${edu[0]}${edu[1] ? ` from ${edu[1]}` : ''}${edu[4] ? ` (${edu[4]})` : ''}.`);
  }
  if (skillsList.length) {
    sentences.push(`Core technical skills include ${skillsList.join(', ')}.`);
  }
  if (proj) {
    sentences.push(`Demonstrated hands-on work through projects such as ${proj[0]}.`);
  }

  return {
    note: 'Built strictly from the details you entered. Review and edit before saving.',
    suggestion: sentences.join(' ').trim() || 'Add your target role, skills, education, or projects first to draft a grounded summary.'
  };
}

export function generateCareerObjective(rawResume, targetCompany = '') {
  const r = normalizeResumeData(rawResume);
  const role = r.role.trim() || 'an entry-level professional role';
  const edu = r.education.find(row => row[0]?.trim());
  const skillsList = r.skills.split(/[,\n]+/).map(s => s.trim()).filter(Boolean).slice(0, 4);
  const orgPhrase = targetCompany.trim() ? ` at ${targetCompany.trim()}` : '';

  const parts = [
    `Seeking a ${role} opportunity${orgPhrase}`
  ];
  if (skillsList.length) parts.push(`where I can apply my foundation in ${skillsList.join(', ')}`);
  if (edu) parts.push(`alongside my ${edu[0]} training`);
  parts.push('to deliver reliable work and grow with the engineering/business team.');

  return {
    note: 'Rule-based career objective using only your supplied fields.',
    objective: parts.join(' ').replace(/\s+/g, ' ').trim()
  };
}

export function generateCoverLetter(rawResume, { company = '', hiringManager = '', targetRole = '' } = {}) {
  const r = normalizeResumeData(rawResume);
  const name = r.name.trim() || '[Your Name]';
  const role = targetRole.trim() || r.role.trim() || '[Target Role]';
  const comp = company.trim() || '[Company Name]';
  const manager = hiringManager.trim() || 'Hiring Manager';
  const skillsList = r.skills.split(/[,\n]+/).map(s => s.trim()).filter(Boolean).slice(0, 6);
  const exp = r.experience.find(row => row[0]?.trim()) || r.internships.find(row => row[0]?.trim());
  const proj = r.projects.find(row => row[0]?.trim());
  const edu = r.education.find(row => row[0]?.trim());

  const paragraphs = [
    `Dear ${manager},`,
    `I am writing to express my interest in the ${role} position at ${comp}.${edu ? ` With a background in ${edu[0]}${edu[1] ? ` from ${edu[1]}` : ''}, I` : ' I'} bring practical preparation and a structured approach to solving problems.`
  ];

  if (exp) {
    paragraphs.push(`In my role as ${exp[0]}${exp[1] ? ` at ${exp[1]}` : ''}, I worked directly on deliverables that strengthened my execution and collaboration skills.`);
  }
  if (proj) {
    paragraphs.push(`Additionally, my project "${proj[0]}"${proj[1] ? ` (${proj[1]})` : ''} demonstrates my ability to take ideas from planning to working implementation.`);
  }
  if (skillsList.length) {
    paragraphs.push(`My technical toolkit includes ${skillsList.join(', ')}, and I am eager to contribute productively to ${comp}'s goals.`);
  }
  paragraphs.push(`Thank you for considering my application. I would welcome the opportunity to discuss how my background aligns with your team's needs.`);
  paragraphs.push(`Sincerely,\n${name}${r.email ? `\n${r.email}` : ''}${r.phone ? ` | ${r.phone}` : ''}`);

  return {
    note: 'Rule-based cover letter draft generated from your actual resume entries. Review and customize before sending.',
    coverLetter: paragraphs.join('\n\n')
  };
}

export function generateLinkedInHeadlines(rawResume) {
  const r = normalizeResumeData(rawResume);
  const role = r.role.trim() || 'Aspiring Professional';
  const skillsList = r.skills.split(/[,\n]+/).map(s => s.trim()).filter(Boolean).slice(0, 4);
  const edu = r.education.find(row => row[0]?.trim());
  const skillsStr = skillsList.join(' | ');

  const headlines = [
    skillsStr ? `${role} | ${skillsStr}` : `${role} | Problem Solver & Builder`,
    edu ? `${role} | ${edu[0]}${skillsList[0] ? ` | ${skillsList[0]} & ${skillsList[1] || 'Technology'}` : ''}` : `${role} | Focused on Clean Execution`,
    skillsList.length >= 2 ? `Aspiring ${role} • Skilled in ${skillsList.slice(0, 3).join(', ')}` : `Open to ${role} Opportunities`,
    `${role}${r.location ? ` (${r.location})` : ''} | Building Practical Solutions${skillsList[0] ? ` with ${skillsList[0]}` : ''}`
  ];

  return {
    note: 'Rule-based headline ideas using only your entered role, education, location, and skills.',
    headlines: headlines.map(h => h.slice(0, 220))
  };
}

export const RESUME_WRITING_TIPS = [
  { title: 'Keep formatting ATS-readable', body: 'Use standard section headings (Education, Experience, Projects, Skills) and avoid putting critical text inside decorative images.' },
  { title: 'Lead bullets with action + outcome', body: 'Start each bullet with a strong past-tense or present-tense verb and include measurable results only where accurate.' },
  { title: 'Tailor skills to the role', body: 'Order your technical skills so the tools mentioned in the job description appear first.' },
  { title: 'One page for freshers, 1–2 pages for experienced', body: 'Keep content concise and remove outdated filler so recruiters see your strongest work immediately.' },
  { title: 'Verify dates and contact links', body: 'Ensure your email, phone, GitHub, and LinkedIn links are accurate and active before exporting your A4 PDF.' }
];

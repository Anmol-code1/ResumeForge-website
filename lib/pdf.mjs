import PDFDocument from 'pdfkit';
import { getTemplate, normalizeResumeData, formatDateRange, DEFAULT_SECTION_ORDER } from './templates.mjs';

const FONT_FAMILIES = {
  sans: { regular: 'Helvetica', bold: 'Helvetica-Bold', italic: 'Helvetica-Oblique', boldItalic: 'Helvetica-BoldOblique' },
  serif: { regular: 'Times-Roman', bold: 'Times-Bold', italic: 'Times-Italic', boldItalic: 'Times-BoldItalic' },
  editorial: { regular: 'Times-Roman', bold: 'Times-Bold', italic: 'Times-Italic', boldItalic: 'Times-BoldItalic' },
  mono: { regular: 'Courier', bold: 'Courier-Bold', italic: 'Courier-Oblique', boldItalic: 'Courier-BoldOblique' }
};

function mmToPt(mm) {
  return (mm * 72) / 25.4;
}

function parseInlineRuns(text) {
  const runs = [];
  const src = String(text || '');
  const regex = /(\*\*[^*]+\*\*|\*[^*]+\*)/g;
  let last = 0;
  let match;
  while ((match = regex.exec(src)) !== null) {
    if (match.index > last) {
      runs.push({ text: src.slice(last, match.index), bold: false, italic: false });
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      runs.push({ text: token.slice(2, -2), bold: true, italic: false });
    } else if (token.startsWith('*') && token.endsWith('*')) {
      runs.push({ text: token.slice(1, -1), bold: false, italic: true });
    }
    last = match.index + token.length;
  }
  if (last < src.length) {
    runs.push({ text: src.slice(last), bold: false, italic: false });
  }
  return runs.length ? runs : [{ text: '', bold: false, italic: false }];
}

function drawStyledParagraph(doc, text, x, width, fonts, fontSize, lineGap, color, align = 'left') {
  const lines = String(text || '').split('\n');
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      doc.moveDown(0.35);
      continue;
    }
    const isBullet = /^([•\-*]|\d+\.)\s+/.test(trimmed);
    const cleanLine = isBullet ? trimmed.replace(/^([•\-*])\s+/, '• ') : trimmed;
    const runs = parseInlineRuns(cleanLine);
    const indent = isBullet ? 10 : 0;
    doc.x = x + indent;
    runs.forEach((run, idx) => {
      const fontName = run.bold && run.italic
        ? fonts.boldItalic
        : run.bold
          ? fonts.bold
          : run.italic
            ? fonts.italic
            : fonts.regular;
      doc.font(fontName).fontSize(fontSize).fillColor(color);
      doc.text(run.text, idx === 0 ? x + indent : undefined, idx === 0 ? doc.y : undefined, {
        width: width - indent,
        lineGap,
        align,
        continued: idx < runs.length - 1
      });
    });
  }
}

function decodePhotoBuffer(dataUrl) {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const match = dataUrl.match(/^data:image\/(png|jpeg|jpg);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) return null;
  try {
    return Buffer.from(match[2], 'base64');
  } catch {
    return null;
  }
}

function hexBrightness(hex) {
  const clean = String(hex || '#254d83').replace('#', '');
  if (clean.length !== 6) return 100;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return (r * 299 + g * 587 + b * 114) / 1000;
}

function sectionLabel(key) {
  const map = {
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
    interests: 'Interests'
  };
  return map[key] || key;
}

function getEffectiveOrder(data, tpl) {
  const base = Array.isArray(data.design?.sectionOrder) && data.design.sectionOrder.length
    ? data.design.sectionOrder
    : (tpl.preferredOrder || DEFAULT_SECTION_ORDER);
  const hidden = new Set(data.design?.hiddenSections || []);
  return base.filter(k => !hidden.has(k));
}

function hasSectionContent(data, key) {
  if (key === 'customSections') return Array.isArray(data.customSections) && data.customSections.some(s => s.title.trim() || s.content.trim());
  if (Array.isArray(data[key])) return data[key].some(r => r.some(c => String(c || '').trim()));
  return Boolean(String(data[key] || '').trim());
}

export function generateResumePdfBuffer(rawResume, overrideTemplateId = null) {
  const normalized = normalizeResumeData(rawResume);
  if (overrideTemplateId) normalized.template = overrideTemplateId;
  const tpl = getTemplate(normalized.template);
  const design = normalized.design;
  const fonts = FONT_FAMILIES[design.fontFamily || tpl.defaultFont] || FONT_FAMILIES.sans;
  const margin = mmToPt(design.pageMargin || 14);
  const accent = design.accentColor || tpl.defaultAccent || '#254d83';
  const textColor = design.textColor || '#1f2937';
  const mutedColor = '#526071';
  const fontSize = design.fontSize || 10.5;
  const headingSize = design.headingSize || 12.5;
  const lineGap = Math.max(1, (design.lineSpacing - 1) * fontSize);
  const secGap = design.sectionSpacing || 14;
  const photoBuf = decodePhotoBuffer(normalized.photo);

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin,
      bufferPages: true,
      info: {
        Title: `${normalized.name || 'Resume'} - ResumeForge`,
        Author: normalized.name || 'ResumeForge User',
        Creator: 'ResumeForge'
      }
    });

    const chunks = [];
    doc.on('data', c => chunks.push(c));
    doc.on('error', reject);
    doc.on('end', () => resolve(Buffer.concat(chunks)));

    const pageW = doc.page.width;
    const pageH = doc.page.height;
    const innerW = pageW - margin * 2;
    const contactItems = [
      normalized.email,
      normalized.phone,
      normalized.location,
      normalized.linkedin,
      normalized.github,
      normalized.portfolio,
      normalized.links
    ].filter(Boolean);
    const contactLine = contactItems.join('  |  ');

    const ensureSpace = (neededPt, x, startYOnNewPage = margin) => {
      if (doc.y + neededPt > pageH - margin) {
        doc.addPage();
        doc.x = x;
        doc.y = startYOnNewPage;
      }
    };

    const drawHeading = (title, x, width, darkSidebar = false) => {
      ensureSpace(headingSize + 24, x);
      const yBefore = doc.y + Math.min(secGap, 12);
      doc.y = yBefore;
      const headColor = darkSidebar ? '#ffffff' : accent;

      if (tpl.headerStyle === 'editorial-clean' || tpl.id === 'minimal') {
        doc.font(fonts.bold).fontSize(headingSize).fillColor(headColor).text(title, x, doc.y, { width });
        doc.y += 4;
      } else if (tpl.id === 'professional' || tpl.id === 'internship') {
        doc.save();
        doc.rect(x, doc.y - 2, width, headingSize + 7).fill(darkSidebar ? '#ffffff22' : '#f1f5f9');
        doc.restore();
        doc.font(fonts.bold).fontSize(headingSize - 0.5).fillColor(headColor).text(title.toUpperCase(), x + 6, doc.y + 1, { width: width - 12 });
        doc.y += 6;
      } else {
        doc.font(fonts.bold).fontSize(headingSize - 0.5).fillColor(headColor).text(title.toUpperCase(), x, doc.y, { width });
        doc.save();
        doc.moveTo(x, doc.y + 2).lineTo(x + width, doc.y + 2).lineWidth(tpl.id === 'executive' ? 1.3 : 0.8).strokeColor(darkSidebar ? '#ffffff66' : accent).stroke();
        doc.restore();
        doc.y += 7;
      }
    };

    const drawSectionBody = (key, x, width, darkSidebar = false) => {
      const bodyColor = darkSidebar ? '#f8fafc' : textColor;
      const subColor = darkSidebar ? '#cbd5e1' : mutedColor;
      const chipBg = darkSidebar ? '#ffffff22' : '#eef2ff';

      if (key === 'customSections') {
        for (const sec of normalized.customSections) {
          if (!sec.title.trim() && !sec.content.trim()) continue;
          drawHeading(sec.title || 'Additional Details', x, width, darkSidebar);
          drawStyledParagraph(doc, sec.content, x, width, fonts, fontSize, lineGap, bodyColor);
        }
        return;
      }

      if (!hasSectionContent(normalized, key)) return;
      drawHeading(sectionLabel(key), x, width, darkSidebar);

      if (key === 'skills' || key === 'softSkills') {
        const rawText = normalized[key];
        if (tpl.id === 'technical' || tpl.id === 'developer' || tpl.id === 'professional' || tpl.id === 'two-column') {
          const items = rawText.split(/[,\n]+/).map(s => s.trim()).filter(Boolean);
          let cx = x;
          let cy = doc.y;
          const padX = 6;
          const pillH = fontSize + 6;
          for (const item of items) {
            const w = Math.min(width, doc.font(fonts.regular).fontSize(fontSize - 1).widthOfString(item) + padX * 2);
            if (cx + w > x + width) {
              cx = x;
              cy += pillH + 4;
            }
            if (cy + pillH > pageH - margin) {
              doc.addPage();
              cx = x;
              cy = margin;
            }
            doc.save();
            doc.roundedRect(cx, cy, w, pillH, 3).fill(chipBg);
            doc.restore();
            doc.font(fonts.regular).fontSize(fontSize - 1).fillColor(darkSidebar ? '#ffffff' : accent).text(item, cx + padX, cy + 3, { width: w - padX * 2, lineBreak: false });
            cx += w + 5;
          }
          doc.y = cy + pillH + 6;
          return;
        }
        drawStyledParagraph(doc, rawText, x, width, fonts, fontSize, lineGap, bodyColor);
        return;
      }

      if (Array.isArray(normalized[key])) {
        for (const row of normalized[key]) {
          if (!row.some(c => String(c || '').trim())) continue;
          ensureSpace(34, x);
          const title = row[0] || '';
          const org = row[1] || '';
          const dates = formatDateRange(row[2] || '', design.dateFormat);
          const details = row[3] || '';
          const score = key === 'education' ? (row[4] || '') : '';

          const dateW = dates ? Math.min(width * 0.35, doc.font(fonts.regular).fontSize(fontSize - 0.5).widthOfString(dates) + 10) : 0;
          const titleY = doc.y;
          doc.font(fonts.bold).fontSize(fontSize + 0.5).fillColor(bodyColor).text(title, x, titleY, { width: width - dateW });
          const afterTitleY = doc.y;
          if (dates) {
            doc.font(fonts.regular).fontSize(fontSize - 0.5).fillColor(subColor).text(dates, x + width - dateW, titleY, { width: dateW, align: 'right' });
          }
          doc.y = Math.max(afterTitleY, doc.y);

          const orgLine = [org, score ? `CGPA / Score: ${score}` : ''].filter(Boolean).join('  •  ');
          if (orgLine) {
            doc.font(fonts.italic).fontSize(fontSize - 0.5).fillColor(subColor).text(orgLine, x, doc.y, { width });
          }
          if (details) {
            doc.y += 2;
            drawStyledParagraph(doc, details, x, width, fonts, fontSize, lineGap, bodyColor);
          }
          doc.y += 5;
        }
        return;
      }

      if (key === 'summary' && tpl.id === 'executive') {
        const startY = doc.y;
        const textH = doc.font(fonts.regular).fontSize(fontSize).heightOfString(normalized[key], { width: width - 16, lineGap });
        doc.save();
        doc.rect(x, startY, width, textH + 14).fill('#f8fafc');
        doc.rect(x, startY, 3, textH + 14).fill(accent);
        doc.restore();
        doc.y = startY + 7;
        drawStyledParagraph(doc, normalized[key], x + 10, width - 16, fonts, fontSize, lineGap, bodyColor);
        doc.y += 6;
        return;
      }

      drawStyledParagraph(doc, normalized[key], x, width, fonts, fontSize, lineGap, bodyColor);
    };

    const drawHeader = () => {
      const nameText = normalized.name || 'Your Name';
      const roleText = normalized.role || '';

      if (tpl.layout === 'banner-two-col' || tpl.headerStyle === 'banner' || tpl.headerStyle === 'dark-banner' || tpl.headerStyle === 'gold-stripe') {
        const bannerBg = tpl.id === 'corporate' ? '#0f172a' : accent;
        const bannerText = hexBrightness(bannerBg) < 145 ? '#ffffff' : '#0f172a';
        const bannerH = 88;
        doc.save();
        doc.rect(0, 0, pageW, bannerH).fill(bannerBg);
        if (tpl.id === 'elite') {
          doc.rect(0, 0, pageW, 5).fill('#d97706');
        }
        doc.restore();

        let textX = margin;
        let textW = innerW;
        if (photoBuf) {
          try {
            doc.image(photoBuf, pageW - margin - 58, 15, { fit: [58, 58] });
            textW -= 68;
          } catch {}
        }

        doc.font(fonts.bold).fontSize(21).fillColor(bannerText).text(nameText, textX, 18, { width: textW });
        if (roleText) {
          doc.font(fonts.regular).fontSize(11.5).fillColor(bannerText).text(roleText, textX, doc.y + 1, { width: textW });
        }
        if (contactLine) {
          doc.font(fonts.regular).fontSize(8.5).fillColor(bannerText).text(contactLine, textX, doc.y + 4, { width: textW });
        }
        doc.y = bannerH + 14;
        return;
      }

      if (tpl.headerStyle === 'terminal') {
        doc.save();
        doc.rect(margin, margin, innerW, 74).fill('#0f172a');
        doc.restore();
        doc.font(fonts.bold).fontSize(19).fillColor('#f8fafc').text(nameText, margin + 14, margin + 12, { width: innerW - 28 });
        if (roleText) {
          doc.font(fonts.regular).fontSize(10.5).fillColor('#38bdf8').text(`// ${roleText}`, margin + 14, doc.y + 2, { width: innerW - 28 });
        }
        if (contactLine) {
          doc.font(fonts.regular).fontSize(8.5).fillColor('#cbd5e1').text(contactLine, margin + 14, doc.y + 4, { width: innerW - 28 });
        }
        doc.y = margin + 88;
        return;
      }

      if (tpl.headerStyle === 'split-contact') {
        const startY = margin;
        const leftW = innerW * 0.58;
        const rightW = innerW * 0.38;
        doc.font(fonts.bold).fontSize(22).fillColor(accent).text(nameText, margin, startY, { width: leftW });
        if (roleText) doc.font(fonts.regular).fontSize(11.5).fillColor(textColor).text(roleText, margin, doc.y + 2, { width: leftW });
        const leftEnd = doc.y;
        doc.font(fonts.regular).fontSize(8.5).fillColor(mutedColor).text(contactItems.join('\n'), margin + leftW + 10, startY + 2, { width: rightW, align: 'right' });
        doc.y = Math.max(leftEnd, doc.y) + 10;
        doc.save();
        doc.moveTo(margin, doc.y).lineTo(pageW - margin, doc.y).lineWidth(1.2).strokeColor(accent).stroke();
        doc.restore();
        doc.y += 10;
        return;
      }

      if (tpl.headerStyle === 'monogram-center' || tpl.headerStyle === 'centered-rule' || tpl.headerStyle === 'double-rule') {
        const align = tpl.id === 'classic' || tpl.id === 'elegant' || tpl.id === 'executive' ? 'center' : 'left';
        if (photoBuf) {
          try {
            doc.image(photoBuf, pageW - margin - 52, margin, { fit: [52, 52] });
          } catch {}
        }
        doc.font(fonts.bold).fontSize(22).fillColor(accent).text(nameText, margin, margin, { width: innerW, align });
        if (roleText) {
          doc.font(tpl.id === 'elegant' ? fonts.italic : fonts.regular).fontSize(11.5).fillColor(textColor).text(roleText, margin, doc.y + 2, { width: innerW, align });
        }
        if (contactLine) {
          doc.font(fonts.regular).fontSize(8.8).fillColor(mutedColor).text(contactLine, margin, doc.y + 4, { width: innerW, align });
        }
        doc.y += 8;
        doc.save();
        doc.moveTo(margin, doc.y).lineTo(pageW - margin, doc.y).lineWidth(tpl.id === 'executive' ? 1.5 : 0.8).strokeColor(accent).stroke();
        if (tpl.id === 'executive') {
          doc.moveTo(margin, doc.y + 3).lineTo(pageW - margin, doc.y + 3).lineWidth(0.5).strokeColor(accent).stroke();
        }
        doc.restore();
        doc.y += 10;
        return;
      }

      // Default / Left-bar / Clean header
      let textX = margin;
      let textW = innerW;
      if (tpl.headerStyle === 'left-bar') {
        doc.save();
        doc.rect(margin, margin, 4, 54).fill(accent);
        doc.restore();
        textX += 12;
        textW -= 12;
      }
      if (photoBuf) {
        try {
          doc.image(photoBuf, pageW - margin - 54, margin, { fit: [54, 54] });
          textW -= 64;
        } catch {}
      }
      doc.font(fonts.bold).fontSize(21).fillColor(accent).text(nameText, textX, margin, { width: textW });
      if (roleText) doc.font(fonts.regular).fontSize(11.5).fillColor(textColor).text(roleText, textX, doc.y + 2, { width: textW });
      if (contactLine) doc.font(fonts.regular).fontSize(8.8).fillColor(mutedColor).text(contactLine, textX, doc.y + 4, { width: textW });
      doc.y += 12;
    };

    const order = getEffectiveOrder(normalized, tpl);
    const isTwoCol = ['two-column-left', 'two-column-right', 'banner-two-col', 'sidebar-colored'].includes(tpl.layout);

    if (!isTwoCol) {
      drawHeader();
      for (const key of order) {
        drawSectionBody(key, margin, innerW, false);
      }
    } else {
      const sideRight = tpl.layout === 'two-column-right';
      const coloredSidebar = tpl.layout === 'sidebar-colored';
      const sidebarW = innerW * 0.33;
      const gap = 18;
      const mainW = innerW - sidebarW - gap;
      const sideX = sideRight ? margin + mainW + gap : margin;
      const mainX = sideRight ? margin : margin + sidebarW + gap;

      if (!coloredSidebar) {
        drawHeader();
      }
      const columnsStartY = coloredSidebar ? margin : doc.y;

      if (coloredSidebar) {
        doc.save();
        doc.rect(0, 0, sideX + sidebarW + 10, pageH).fill(accent);
        doc.restore();
      } else {
        doc.save();
        doc.rect(sideX - 6, columnsStartY - 4, sidebarW + 12, pageH - columnsStartY - margin + 4).fill('#f8fafc');
        doc.restore();
      }

      const sidebarSet = new Set(tpl.sidebarSections || ['skills', 'softSkills', 'languages', 'certifications']);
      const sideKeys = order.filter(k => sidebarSet.has(k));
      const mainKeys = order.filter(k => !sidebarSet.has(k));

      // Draw sidebar on Page 0 first
      doc.x = sideX;
      doc.y = columnsStartY;
      if (coloredSidebar) {
        if (photoBuf) {
          try {
            doc.image(photoBuf, sideX, doc.y, { fit: [64, 64] });
            doc.y += 70;
          } catch {}
        }
        doc.font(fonts.bold).fontSize(17).fillColor('#ffffff').text(normalized.name || 'Your Name', sideX, doc.y, { width: sidebarW });
        if (normalized.role) {
          doc.font(fonts.regular).fontSize(10).fillColor('#e2e8f0').text(normalized.role, sideX, doc.y + 2, { width: sidebarW });
        }
        if (contactItems.length) {
          doc.y += 8;
          doc.font(fonts.regular).fontSize(8.2).fillColor('#f1f5f9').text(contactItems.join('\n'), sideX, doc.y, { width: sidebarW });
        }
        doc.y += 8;
      }

      for (const key of sideKeys) {
        drawSectionBody(key, sideX, sidebarW, coloredSidebar);
      }

      // Switch back to page 0 for main column
      doc.switchToPage(0);
      doc.x = mainX;
      doc.y = columnsStartY;
      for (const key of mainKeys) {
        drawSectionBody(key, mainX, mainW, false);
      }
    }

    doc.end();
  });
}

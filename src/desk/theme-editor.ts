// Skin / theme editor: every named color, live preview, save as a custom theme and set the
// default. Custom themes apply to all windows (main and pop-outs).

import { h, dialog, toast } from './ui';
import { THEME_KEYS, loadThemes, saveCustomThemes, activeTheme, applyTheme, setActiveTheme, BUILTIN_THEMES, type Theme } from './theme';

export async function themeEditor(doc: Document = document) {
  const original = activeTheme();
  let working: Theme = { ...original };
  const picker = h('select', { doc }, ...loadThemes().map(t => h('option', { value: t.name, doc }, t.name)));
  picker.value = original.name;
  const grid = h('div', { class: 'theme-grid', doc });
  const render = () => {
    grid.replaceChildren();
    let group = '';
    for (const { key, label, group: g } of THEME_KEYS) {
      if (g !== group) { group = g; grid.append(h('div', { class: 'theme-group', doc }, g)); }
      const input = h('input', { type: 'color', value: working[key], doc });
      input.addEventListener('input', () => { working = { ...working, [key]: input.value }; applyTheme(working); });
      grid.append(h('label', { class: 'theme-row', doc }, input, h('span', { doc }, label), h('button', { class: 'icon-button', title: 'Reset to the theme value', html: '↺', doc, onclick: (e: MouseEvent) => { e.preventDefault(); const base = loadThemes().find(t => t.name === picker.value) || original; working = { ...working, [key]: base[key] }; input.value = working[key]; applyTheme(working); } })));
    }
  };
  picker.addEventListener('change', () => { working = { ...(loadThemes().find(t => t.name === picker.value) || original) }; applyTheme(working); render(); });
  render();
  const body = h('div', { class: 'theme-editor', doc }, h('div', { class: 'pick-top', doc }, h('span', { doc }, 'Theme'), picker), grid);
  const choice = await dialog('Skin / theme settings', body, [{ id: 'default', label: 'Set as default', kind: 'warn' }, { id: 'cancel', label: 'Cancel', kind: 'outline' }, { id: 'apply', label: 'Apply', kind: 'outline' }, { id: 'save', label: 'Save as…', kind: 'primary' }], doc);
  if (choice === 'cancel' || choice === 'close') { applyTheme(original); return; }
  if (choice === 'save') {
    const name = prompt('Theme name', BUILTIN_THEMES.some(b => b.name === working.name) ? working.name + ' (custom)' : working.name);
    if (!name) { applyTheme(original); return; }
    const themes = loadThemes().filter(t => t.name !== name); themes.push({ ...working, name }); saveCustomThemes(themes); setActiveTheme(name); toast('Theme saved: ' + name, 'info', doc); return;
  }
  if (choice === 'default') { const themes = loadThemes(); if (!themes.some(t => t.name === working.name)) { themes.push(working); saveCustomThemes(themes); } setActiveTheme(working.name); return; }
  applyTheme(working); // 'apply': this session only
}

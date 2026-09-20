import type { BundleData, BundleCapture } from './bundle.js';

// Serialized into the standalone report after tsc compilation. No runtime imports.
export function reportClient() {
  const data: BundleData = JSON.parse(document.getElementById('report-data')!.textContent!);
  const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const page = el<HTMLSelectElement>('page'), viewport = el<HTMLSelectElement>('viewport'), overlay = el<HTMLSelectElement>('overlay');
  const scale = el<HTMLSelectElement>('scale'), severity = el<HTMLSelectElement>('severity'), scope = el<HTMLSelectElement>('scope');
  const image = el<HTMLImageElement>('shot'), canvas = el<HTMLDivElement>('canvas');
  let active: BundleCapture | undefined, imageURL: string | undefined;
  const text = (id: string, value: string) => { el(id).textContent = value; };
  const node = <K extends keyof HTMLElementTagNameMap>(tag: K, value?: string, cls?: string) => { const n = document.createElement(tag); if (value !== undefined) n.textContent = value; if (cls) n.className = cls; return n; };
  const option = (select: HTMLSelectElement, label: string, value: string) => { const o = node('option', label); o.value = value; select.append(o); };
  text('target', data.target);
  text('summary', `${data.selectedCount} pages · ${data.captures.length}/${data.expectedCount} captures · ${data.findings.length} grouped findings · ${(data.durationMs / 1000).toFixed(1)}s scan`);
  text('timestamp', `Captured ${new Date(data.startedAt).toLocaleString()}`);
  for (const url of [...new Set(data.captures.map(c => c.url))]) { let label = url; try { label = new URL(url).pathname; } catch { /* use literal URL */ } option(page, label, url); }
  function coverage() {
    const root = el('coverage-content'), list = node('ul');
    const warnings = [...data.discoveryWarnings, ...data.failures.map(f => `${f.url} / ${f.viewport}: ${f.error}`), ...data.captures.flatMap(c => c.warnings.map(w => `${c.url} / ${c.viewport}: ${w}`))];
    if (!warnings.length) root.append(node('p', 'No capture failures or explicit coverage warnings.'));
    for (const warning of warnings) list.append(node('li', warning));
    if (warnings.length) root.append(list);
  }
  function selectCapture(id: string) {
    const c = data.captures.find(c => c.id === id); if (!c) return;
    page.value = c.url; setViewports(c.id); show();
  }
  function showEvidence(id: string, boxY?: number) {
    selectCapture(id);
    // The screenshot is width-scaled; derive scroll offset from the displayed CSS width.
    const position = () => { const factor = scale.value === 'actual' ? 1 : canvas.clientWidth / active!.width; canvas.scrollTop = Math.max(0, ((boxY ?? 0) + (overlay.value === 'original' ? 0 : 140)) * factor - 60); };
    if (image.complete) position(); else image.addEventListener('load', position, { once: true });
    canvas.focus({ preventScroll: true }); canvas.scrollIntoView({ block: 'nearest' });
  }
  function findings() {
    const root = el('finding-list'); root.replaceChildren();
    const snapshot = active ? `snapshots/${active.id}.json` : '';
    const visible = data.findings.filter(f => (severity.value === 'all' || f.severity === severity.value) && (scope.value === 'all' || f.evidence.some(e => e.snapshot === snapshot)));
    text('finding-count', `${visible.length} ${visible.length === 1 ? 'group' : 'groups'}`);
    if (!visible.length) root.append(node('p', 'No findings match this view and priority. This is not a guarantee of a defect-free layout.', 'empty'));
    for (const f of visible) {
      const article = node('article', undefined, 'finding');
      const meta = node('div', undefined, 'finding-meta'); meta.append(node('span', f.severity, `priority ${f.severity}`), node('span', f.confidence === 'high' ? 'Measured finding' : 'Review candidate'), node('code', f.id));
      article.append(meta, node('h3', f.title), node('p', f.explanation));
      const fix = node('p'); fix.append(node('strong', 'Suggested fix. '), document.createTextNode(f.recommendation)); article.append(fix);
      const accept = node('p'); accept.append(node('strong', 'Acceptance. '), document.createTextNode(f.acceptance)); article.append(accept);
      const evidence = scope.value === 'all' ? f.evidence : f.evidence.filter(e => e.snapshot === snapshot);
      const details = node('details'); details.append(node('summary', `${evidence.length} measurements & selectors`));
      for (const e of evidence) {
        const row = node('div', undefined, 'measurement'); row.append(node('p', `${e.url} · ${e.viewport}`), node('code', e.selector), node('p', e.actual), node('p', `Expected: ${e.expected}`));
        if (e.box) row.append(node('p', `x=${e.box.x}, y=${e.box.y}, width=${e.box.width}, height=${e.box.height}px`));
        const id = e.snapshot.replace(/^snapshots\//, '').replace(/\.json$/, '');
        if (data.captures.some(c => c.id === id)) { const button = node('button', 'Show this evidence'); button.type = 'button'; button.addEventListener('click', () => showEvidence(id, e.box?.y)); row.append(button); }
        details.append(row);
      }
      article.append(details); root.append(article);
    }
  }
  function setViewports(preferred?: string) {
    const previous = active?.viewport; viewport.replaceChildren();
    const captures = data.captures.filter(c => c.url === page.value);
    for (const c of captures) option(viewport, `${c.viewport} · ${c.width}px`, c.id);
    viewport.value = captures.find(c => c.id === preferred)?.id ?? captures.find(c => c.viewport === previous)?.id ?? captures[0]?.id ?? '';
  }
  function show() {
    active = data.captures.find(c => c.id === viewport.value);
    if (!active) return;
    const c = active; const columnsOption = overlay.querySelector<HTMLOptionElement>('option[value=columns]')!;
    columnsOption.disabled = !c.columns;
    if (overlay.value === 'columns' && !c.columns) overlay.value = 'alignment';
    text('capture-title', c.title || c.url); text('dimensions', `${c.width} × ${c.height}px`);
    text('view-note', overlay.value === 'columns' ? c.gridNote : overlay.value === 'alignment' ? 'Measured lines and review regions. SVG legend above the capture; original coordinates preserved.' : 'Unmodified capture. Geometry and notes refer to CSS pixels in this image.');
    canvas.classList.toggle('actual', scale.value === 'actual'); canvas.style.setProperty('--capture-width', `${c.width}px`);
    if (imageURL) { URL.revokeObjectURL(imageURL); imageURL = undefined; }
    image.alt = `${c.title} — ${c.viewport}, ${overlay.selectedOptions[0]!.textContent}`;
    el('image-error').hidden = true;
    if (overlay.value === 'original') image.src = `data:image/jpeg;base64,${c.jpeg}`;
    else {
      const svg = (overlay.value === 'columns' ? c.columns! : c.alignment).replace('data:image/jpeg;base64,"', `data:image/jpeg;base64,${c.jpeg}"`);
      imageURL = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' })); image.src = imageURL;
    }
    canvas.scrollTop = 0;
    history.replaceState(null, '', `#capture=${encodeURIComponent(c.id)}`);
    findings();
  }
  page.addEventListener('change', () => { setViewports(); show(); });
  for (const control of [viewport, overlay, scale]) control.addEventListener('change', show);
  for (const control of [scope, severity]) control.addEventListener('change', findings);
  image.addEventListener('error', () => { el('image-error').hidden = false; });
  el('download').addEventListener('click', () => {
    const url = URL.createObjectURL(new Blob([data.markdown], { type: 'text/markdown;charset=utf-8' }));
    const a = node('a'); a.href = url; a.download = 'AGENT-REPORT.md'; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  coverage();
  const initial = new URLSearchParams(location.hash.slice(1)).get('capture');
  if (data.captures.length) { if (initial && data.captures.some(c => c.id === initial)) selectCapture(initial); else { setViewports(); show(); } }
  else { image.hidden = true; el('no-captures').hidden = false; for (const c of [page, viewport, overlay, scale]) c.disabled = true; scope.value = 'all'; findings(); }
}

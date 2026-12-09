import { LISTING_ITEM_SYMBOLS, NodeListingItem, ProjectSchema } from '../types/schema';
import { LayoutEngine } from './LayoutEngine';
import { FileSystemService } from './FileSystemService';
import { LoggerService } from './LoggerService';

export interface ExportOptions {
  /** Render in dark mode with glow effects */
  darkMode?: boolean;
  /** Live Canvas theme; when matching darkMode, the exact rendered Canvas SVG DOM is cloned directly */
  canvasIsDark?: boolean;
  /** Prefer cloning the live #wode-canvas-svg DOM so exported output matches Canvas 1:1 */
  useLiveCanvas?: boolean;
  /** Optional expanded listing IDs; when omitted in headless mode, all nodes with listings expand automatically */
  expandedListings?: Set<string>;
}

export class ExportService {
  private static collectInlineCss(): string {
    if (typeof document === 'undefined') return '';
    const chunks: string[] = [];
    for (const sheet of Array.from(document.styleSheets)) {
      try {
        const rules = sheet.cssRules;
        if (!rules) continue;
        const sheetCss: string[] = [];
        for (const rule of Array.from(rules)) {
          const text = rule.cssText;
          // Keep export 100% offline — strip any external @import if present
          if (text.trimStart().startsWith('@import')) continue;
          sheetCss.push(text);
        }
        if (sheetCss.length > 0) {
          chunks.push(sheetCss.join('\n'));
        }
      } catch {
        // Cross-origin stylesheet cannot be read; ignore safely
      }
    }
    return chunks.join('\n');
  }

  private static captureLiveCanvasSvg(
    isDark: boolean,
    svgBg: string
  ): { svgMarkup: string; width: number; height: number; inlinedCss: string } | null {
    if (typeof document === 'undefined') return null;
    const svgEl = document.getElementById('wode-canvas-svg') as SVGSVGElement | null;
    if (!svgEl) return null;

    const width = Math.max(400, Number(svgEl.getAttribute('data-canvas-width')) || 1200);
    const height = Math.max(300, Number(svgEl.getAttribute('data-canvas-height')) || 800);

    const clone = svgEl.cloneNode(true) as SVGSVGElement;
    clone.querySelectorAll('[data-export-ignore="true"]').forEach((el) => el.remove());

    clone.removeAttribute('class');
    clone.removeAttribute('style');
    clone.setAttribute('id', 'diagram-svg');
    clone.setAttribute('width', String(width));
    clone.setAttribute('height', String(height));
    clone.setAttribute('viewBox', `0 0 ${width} ${height}`);
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('style', `background: ${svgBg}; display: block; overflow: visible;`);

    const svgNs = 'http://www.w3.org/2000/svg';
    let defs = clone.querySelector('defs');
    if (!defs) {
      defs = document.createElementNS(svgNs, 'defs');
      clone.insertBefore(defs, clone.firstChild);
    }

    const pattern = document.createElementNS(svgNs, 'pattern');
    pattern.setAttribute('id', 'wode-export-grid');
    pattern.setAttribute('width', '24');
    pattern.setAttribute('height', '24');
    pattern.setAttribute('patternUnits', 'userSpaceOnUse');
    const dot = document.createElementNS(svgNs, 'circle');
    dot.setAttribute('cx', '12');
    dot.setAttribute('cy', '12');
    dot.setAttribute('r', '0.75');
    dot.setAttribute('fill', isDark ? '#1E293B' : '#CBD5E1');
    dot.setAttribute('opacity', isDark ? '0.5' : '0.4');
    pattern.appendChild(dot);
    defs.appendChild(pattern);

    const bgRect = document.createElementNS(svgNs, 'rect');
    bgRect.setAttribute('width', '100%');
    bgRect.setAttribute('height', '100%');
    bgRect.setAttribute('fill', 'url(#wode-export-grid)');
    if (defs.nextSibling) {
      clone.insertBefore(bgRect, defs.nextSibling);
    } else {
      clone.appendChild(bgRect);
    }

    return {
      svgMarkup: clone.outerHTML,
      width,
      height,
      inlinedCss: this.collectInlineCss(),
    };
  }

  private static renderListingsMarkup(listings: NodeListingItem[] | undefined, isDark: boolean): string {
    if (!listings || listings.length === 0) return '';
    const itemColor = isDark ? '#94A3B8' : '#475569';
    const rows = listings
      .map((item) => {
        const symbol = LISTING_ITEM_SYMBOLS[item.type]?.icon || '📝';
        return `<div style="display: flex; align-items: center; gap: 4px; font-size: 10px; line-height: 16px; color: ${itemColor}; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; min-width: 0;">
          <span style="flex-shrink: 0; line-height: 1; display: inline-flex; align-items: center;">${symbol}</span>
          <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${this.escapeXml(item.name)}</span>
        </div>`;
      })
      .join('');
    return `<div style="margin-top: 4px; display: flex; flex-direction: column; gap: 2px; width: 100%;">${rows}</div>`;
  }

  /**
   * Build standalone HTML string with embedded viewer, diagram titles, expanded listings, and Legend
   */
  public static buildHtml(schema: ProjectSchema, options: ExportOptions = {}): string {
    const projectName = schema.metadata.project_name || 'Workflow Diagram';
    const jsonSource = JSON.stringify(schema, null, 2);
    const isDark = !!options.darkMode;

    const effectiveExpanded = new Set<string>(options.expandedListings || []);
    if (!options.expandedListings) {
      const collectExpanded = (nodes?: Array<{ instance_id: string; listings?: NodeListingItem[] }>) => {
        (nodes || []).forEach((n) => {
          if (n.listings && n.listings.length > 0) {
            effectiveExpanded.add(n.instance_id);
          }
        });
      };
      collectExpanded(schema.nodes);
      (schema.frames || []).forEach((f) => collectExpanded(f.nodes));
      (schema.diagrams || []).forEach((d) => {
        collectExpanded(d.nodes);
        (d.frames || []).forEach((f) => collectExpanded(f.nodes));
      });
    }

    const canUseLiveCanvas =
      options.useLiveCanvas !== false &&
      (options.canvasIsDark === undefined || options.canvasIsDark === isDark);
    const liveSvgBg = isDark ? '#0B0F17' : '#FFFFFF';
    const capturedCanvas = canUseLiveCanvas ? this.captureLiveCanvasSvg(isDark, liveSvgBg) : null;

    const layout = capturedCanvas ? null : LayoutEngine.calculate(schema, effectiveExpanded);

    // Color palette
    const palette = isDark
      ? {
          laneEven: '#0F172A',
          laneOdd: '#131D31',
          laneBorder: '#1E293B',
          cardBg: '#1E293B',
          cardBorder: '#334155',
          textFill: '#F1F5F9',
          nodeBg: '#1E293B',
          nodeBorder: '#334155',
          nodeBorderSelected: '#3B82F6',
          nodeTitle: '#F1F5F9',
          nodeLabel: '#94A3B8',
          edgeColor: '#94A3B8',
          edgeMacroColor: '#818CF8',
          edgeLabelBg: '#1E293B',
          edgeLabelBorder: '#94A3B8',
          edgeLabelText: '#F1F5F9',
          frameFill: '#64748B20',
          frameStroke: '#475569',
          frameLabelBg: '#475569',
          frameLabelText: '#FFFFFF',
          bodyBg: '#0B0F17',
          headerBg: '#0F172A',
          headerBorder: '#1E293B',
          headerText: '#F1F5F9',
          cardBgMain: '#0F172A',
          cardBorderMain: '#1E293B',
          badgeBg: '#1E293B',
          badgeText: '#818CF8',
          storageBg: '#082F49',
          storageHeader: '#0C4A6E',
          storageTitle: '#7DD3FC',
          storageLabel: '#38BDF8',
          mediatorBg: '#2E1065',
          mediatorBorder: '#7C3AED',
          mediatorTitle: '#C4B5FD',
          mediatorLabel: '#A78BFA',
          gridStroke: '#1E293B',
          svgBg: '#0B0F17',
        }
      : {
          laneEven: '#FFFFFF',
          laneOdd: '#F8FAFC',
          laneBorder: '#E2E8F0',
          cardBg: '#FFFFFF',
          cardBorder: '#E2E8F0',
          textFill: '#334155',
          nodeBg: '#FFFFFF',
          nodeBorder: '#E2E8F0',
          nodeBorderSelected: '#3B82F6',
          nodeTitle: '#1E293B',
          nodeLabel: '#64748B',
          edgeColor: '#64748B',
          edgeMacroColor: '#6366F1',
          edgeLabelBg: '#FFFFFF',
          edgeLabelBorder: '#64748B',
          edgeLabelText: '#475569',
          frameFill: '#64748B05',
          frameStroke: '#94A3B8',
          frameLabelBg: '#475569',
          frameLabelText: '#FFFFFF',
          bodyBg: '#F1F5F9',
          headerBg: '#FFFFFF',
          headerBorder: '#E2E8F0',
          headerText: '#1E293B',
          cardBgMain: '#FFFFFF',
          cardBorderMain: '#E2E8F0',
          badgeBg: '#EEF2FF',
          badgeText: '#4F46E5',
          storageBg: '#F0F9FF',
          storageHeader: '#E0F2FE',
          storageTitle: '#0369A1',
          storageLabel: '#0EA5E9',
          mediatorBg: '#F5F3FF',
          mediatorBorder: '#7C3AED',
          mediatorTitle: '#5B21B6',
          mediatorLabel: '#7C3AED',
          gridStroke: '#CBD5E1',
          svgBg: '#FFFFFF',
        };

    // Build standalone SVG markup (skipped when direct live Canvas SVG capture succeeds)
    const diagramHeadersSvg = ((layout?.diagramHeaders) || [])
      .map((dh) => {
        const bg = dh.isActive
          ? isDark ? '#1E293B' : '#EFF6FF'
          : isDark ? '#0F172A' : '#F8FAFC';
        const stroke = dh.isActive ? '#3B82F6' : isDark ? '#334155' : '#CBD5E1';
        const strokeWidth = dh.isActive ? 1.75 : 1;
        const badgeBg = '#2563EB';
        const titleFill = dh.isActive
          ? isDark ? '#60A5FA' : '#1D4ED8'
          : isDark ? '#F1F5F9' : '#1E293B';
        const metaFill = isDark ? '#94A3B8' : '#64748B';
        const titleText = this.escapeXml(dh.title);
        const summaryX = dh.x + 52 + Math.min(dh.title.length * 8.2, 380);
        return `
        <g data-diagram-header="true" data-diagram-id="${this.escapeXml(dh.id)}" data-diagram-order="${dh.order}" data-diagram-title="${titleText}" data-diagram-y="${dh.y}">
          <rect x="${dh.x}" y="${dh.y}" width="${dh.width}" height="${dh.height}" rx="8" fill="${bg}" stroke="${stroke}" stroke-width="${strokeWidth}" />
          <rect x="${dh.x + 8}" y="${dh.y + 7}" width="26" height="22" rx="6" fill="${badgeBg}" />
          <text x="${dh.x + 21}" y="${dh.y + 22}" text-anchor="middle" fill="#FFFFFF" font-size="11" font-weight="700" font-family="system-ui, sans-serif">#${dh.order}</text>
          <text x="${dh.x + 42}" y="${dh.y + 22}" fill="${titleFill}" font-size="13" font-weight="700" font-family="system-ui, sans-serif">${titleText}</text>
          <text x="${summaryX}" y="${dh.y + 22}" fill="${metaFill}" font-size="11" font-weight="500" font-family="system-ui, sans-serif">• ${dh.frameCount} frame(s) (${dh.nodeCount} tasks)</text>
        </g>`;
      })
      .join('\n');

    const lanesSvg = (layout?.swimlanes || [])
      .map((lane, idx) => {
        const isEven = idx % 2 === 0;
        const bgFill = isEven ? palette.laneEven : palette.laneOdd;
        const roleName = lane.roleName;
        const p = palette;
        const cardTop = lane.y + 12;
        const cardHeight = lane.height - 24;

        return `
        <g>
          <rect x="0" y="${lane.y}" width="${lane.width}" height="${lane.height}" fill="${bgFill}" />
          <line x1="0" y1="${lane.y + lane.height}" x2="${lane.width}" y2="${lane.y + lane.height}" stroke="${p.laneBorder}" stroke-width="1" />
          <rect x="10" y="${cardTop}" width="180" height="${cardHeight}" rx="8" fill="${p.cardBg}" stroke="${p.cardBorder}" stroke-width="1.5" ${isDark ? 'filter="drop-shadow(0 2px 4px rgba(0,0,0,0.4))"' : 'filter="drop-shadow(0 1px 3px rgba(0,0,0,0.05))"'} />
          <rect x="10" y="${cardTop}" width="6" height="${cardHeight}" rx="3" fill="${lane.color}" />
          <foreignObject x="26" y="${cardTop}" width="154" height="${cardHeight}" style="overflow: hidden;">
            <div xmlns="http://www.w3.org/1999/xhtml" style="width: 100%; height: 100%; display: flex; flex-direction: column; justify-content: center; text-align: left; padding-right: 8px; box-sizing: border-box; pointer-events: none; user-select: none;">
              <span style="font-weight: 700; font-size: 12px; line-height: 1.35; color: ${p.textFill}; word-break: break-word; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;">
                ${this.escapeXml(roleName)}
              </span>
            </div>
          </foreignObject>
        </g>`;
      })
      .join('\n');

    const framesSvg = (layout?.frames || [])
      .map(
        (f) => {
          const p = palette;
          return `
        <g>
          <rect x="${f.x}" y="${f.y}" width="${f.width}" height="${f.height}" rx="12" fill="${p.frameFill}" stroke="${p.frameStroke}" stroke-width="1" stroke-dasharray="6 4" />
          <g transform="translate(${f.x + 12}, ${f.y - 12})">
            <rect x="0" y="0" width="${Math.max(90, f.title.length * 7 + 36)}" height="24" rx="12" fill="${p.frameLabelBg}" />
            <text x="10" y="16" font-size="11" font-weight="700" fill="${p.frameLabelText}" font-family="system-ui, sans-serif">#${f.order} ${this.escapeXml(f.title)}</text>
          </g>
        </g>`;
        }
      )
      .join('\n');

    const edgesSvg = (layout?.edges || [])
      .map((e) => {
        const p = palette;
        const strokeColor = e.color || (e.isMacro ? p.edgeMacroColor : p.edgeColor);
        const strokeWidth = e.isMacro ? 2.25 : 1.75;
        const marker = e.isMacro ? 'url(#arrow-macro)' : 'url(#arrow-normal)';
        let dash = '';
        if (e.flowType === 'dashed') dash = 'stroke-dasharray="6 4"';
        else if (e.flowType === 'dotted') dash = 'stroke-dasharray="2 3"';

        const glowAttr = isDark ? `filter="drop-shadow(0 0 3px ${strokeColor}99)"` : '';
        const isCustomLabel = !!e.labelCustom;

        const labelMarkup = e.label
          ? `
          <g transform="translate(${e.labelX}, ${e.labelY})">
            <rect x="${-e.label.length * 3.5 - 8}" y="-10" width="${e.label.length * 7 + 16}" height="20" rx="10" fill="${p.edgeLabelBg}" stroke="${strokeColor}" stroke-width="${isCustomLabel ? 2 : 1.25}" ${isCustomLabel ? 'stroke-dasharray="3 2"' : ''} ${isDark ? 'filter="drop-shadow(0 2px 4px rgba(0,0,0,0.5))"' : 'filter="drop-shadow(0 1px 2px rgba(0,0,0,0.08))"'} />
            <text x="0" y="4" text-anchor="middle" font-size="10" font-weight="600" fill="${p.edgeLabelText}" font-family="system-ui, sans-serif">${this.escapeXml(e.label)}</text>
          </g>`
          : '';
        return `
        <g>
          <path d="${e.pathD}" fill="none" stroke="${strokeColor}" stroke-width="${strokeWidth}" ${dash} ${glowAttr} marker-end="${marker}" stroke-linecap="round" />
          ${labelMarkup}
        </g>`;
      })
      .join('\n');

    const nodesSvg = (layout?.nodes || [])
      .map((n) => {
        const isStorage = n.nodeKind === 'storage';
        const isMediator = n.nodeKind === 'mediator';
        const isSpecial = isStorage || isMediator;
        const kindColor = isStorage ? '#0284C7' : isMediator ? '#7C3AED' : n.color;
        const p = palette;

        let glowFilter = '';
        if (isDark) {
          glowFilter = isSpecial
            ? `filter="drop-shadow(0 0 8px ${kindColor}73)"`
            : `filter="drop-shadow(0 0 6px ${n.color}55)"`;
        } else {
          glowFilter = 'filter="drop-shadow(0 2px 4px rgba(0,0,0,0.06))"';
        }

        if (isMediator) {
          const titleColor = isDark ? p.mediatorTitle : '#5B21B6';
          const labelColor = isDark ? p.mediatorLabel : '#7C3AED';
          const labelText = n.customLabel || 'KÊNH TRUNG GIAN';
          return `
        <g transform="translate(${n.x}, ${n.y})">
          <rect x="0" y="0" width="${n.width}" height="${n.height}" rx="20" fill="${p.mediatorBg}" stroke="${p.mediatorBorder}" stroke-width="2" stroke-dasharray="6 3" ${glowFilter} />
          <foreignObject x="8" y="4" width="${n.width - 16}" height="${n.height - 8}" style="overflow: hidden;">
            <div xmlns="http://www.w3.org/1999/xhtml" style="width: 100%; height: 100%; display: flex; flex-direction: column; justify-content: space-between; text-align: left; box-sizing: border-box; pointer-events: none; user-select: none;">
              <div style="display: flex; align-items: flex-start; gap: 6px; width: 100%;">
                <div style="width: 16px; height: 16px; border-radius: 9999px; background-color: #7C3AED; color: white; display: flex; align-items: center; justify-content: center; flex-shrink: 0; margin-top: 2px;">
                  ${this.getSpecialIconSvg('mediator', 10)}
                </div>
                <span style="font-weight: 700; font-size: 12px; line-height: 1.35; color: ${titleColor}; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; word-break: break-word; flex: 1; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;">
                  ${this.escapeXml(n.title)}
                </span>
              </div>
              <div style="flex: 1; display: flex; flex-direction: column; justify-content: ${n.listings && n.listings.length > 0 ? 'flex-start' : 'center'}; min-height: 0; margin-top: 4px;">
                <span style="font-size: 10px; font-weight: 600; letter-spacing: 0.05em; text-transform: uppercase; color: ${labelColor}; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; word-break: break-word;">
                  ${this.escapeXml(labelText)}
                </span>
                ${this.renderListingsMarkup(n.listings, isDark)}
              </div>
            </div>
          </foreignObject>
        </g>`;
        }

        if (isStorage) {
          const titleColor = isDark ? p.storageTitle : '#0369A1';
          const labelColor = isDark ? p.storageLabel : '#0284C7';
          const labelText = n.customLabel || 'STORAGE OBJECT';
          return `
        <g transform="translate(${n.x}, ${n.y})">
          <rect x="0" y="0" width="${n.width}" height="${n.height}" rx="10" fill="${p.storageBg}" stroke="#0284C7" stroke-width="2" ${glowFilter} />
          <path d="M 0 10 Q ${n.width / 2} 18 ${n.width} 10 L ${n.width} 0 Q ${n.width / 2} -4 0 0 Z" fill="${p.storageHeader}" />
          <foreignObject x="8" y="4" width="${n.width - 16}" height="${n.height - 8}" style="overflow: hidden;">
            <div xmlns="http://www.w3.org/1999/xhtml" style="width: 100%; height: 100%; display: flex; flex-direction: column; justify-content: space-between; text-align: left; box-sizing: border-box; pointer-events: none; user-select: none;">
              <div style="display: flex; align-items: flex-start; gap: 6px; width: 100%;">
                <div style="width: 16px; height: 16px; border-radius: 9999px; background-color: #0284C7; color: white; display: flex; align-items: center; justify-content: center; flex-shrink: 0; margin-top: 2px;">
                  ${this.getSpecialIconSvg('storage', 10)}
                </div>
                <span style="font-weight: 700; font-size: 12px; line-height: 1.35; color: ${titleColor}; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; word-break: break-word; flex: 1; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;">
                  ${this.escapeXml(n.title)}
                </span>
              </div>
              <div style="flex: 1; display: flex; flex-direction: column; justify-content: ${n.listings && n.listings.length > 0 ? 'flex-start' : 'center'}; min-height: 0; margin-top: 4px;">
                <span style="font-size: 10px; font-weight: 600; letter-spacing: 0.05em; text-transform: uppercase; color: ${labelColor}; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; word-break: break-word;">
                  ${this.escapeXml(labelText)}
                </span>
                ${this.renderListingsMarkup(n.listings, isDark)}
              </div>
            </div>
          </foreignObject>
        </g>`;
        }

        // Standard Node
        const hasCornerSymbol = n.cornerSymbol && n.cornerSymbol !== 'none';
        const cornerSymbolMarkup = hasCornerSymbol
          ? `<span style="width: 16px; height: 16px; border-radius: 4px; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; background-color: ${n.color}25; color: ${n.color}; margin-top: 2px;">
              ${this.getSymbolSvg(n.cornerSymbol, 11)}
            </span>`
          : '';

        let noteMarkup = '';
        if (n.customLabel) {
          noteMarkup = `<p style="font-size: 11px; line-height: 1.35; color: ${p.nodeLabel}; word-break: break-word; white-space: pre-wrap; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;">${this.escapeXml(n.customLabel)}</p>`;
        } else {
          noteMarkup = `<span style="font-size: 10px; color: ${isDark ? '#64748B' : '#94A3B8'}; font-style: italic; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;">(Double click to add note)</span>`;
        }

        const listingsMarkup = this.renderListingsMarkup(n.listings, isDark);

        return `
        <g transform="translate(${n.x}, ${n.y})">
          <rect x="0" y="0" width="${n.width}" height="${n.height}" rx="8" fill="${p.nodeBg}" stroke="${p.nodeBorder}" stroke-width="1.5" ${glowFilter} />
          <rect x="0" y="0" width="5" height="${n.height}" rx="2" fill="${n.color}" />
          <foreignObject x="8" y="4" width="${n.width - 16}" height="${n.height - 8}" style="overflow: hidden;">
            <div xmlns="http://www.w3.org/1999/xhtml" style="width: 100%; height: 100%; display: flex; flex-direction: column; justify-content: flex-start; text-align: left; box-sizing: border-box; pointer-events: none; user-select: none;">
              <div style="display: flex; align-items: flex-start; justify-content: space-between; gap: 4px; width: 100%;">
                <span style="font-weight: 700; font-size: 12px; line-height: 1.35; color: ${p.nodeTitle}; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; word-break: break-word; flex: 1; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;">
                  ${this.escapeXml(n.title)}
                </span>
                ${cornerSymbolMarkup}
              </div>
              <div style="flex: 1; display: flex; flex-direction: column; justify-content: ${listingsMarkup ? 'flex-start' : 'center'}; min-height: 0; margin-top: 4px;">
                ${noteMarkup}
                ${listingsMarkup}
              </div>
            </div>
          </foreignObject>
        </g>`;
      })
      .join('\n');

    const legendsSvg = (layout?.diagramLegends || [])
      .filter((leg) => leg.enabled && leg.visibleItems.length > 0)
      .map((leg) => {
        const bg = isDark ? 'rgba(15, 23, 42, 0.9)' : 'rgba(255, 255, 255, 0.96)';
        const border = isDark ? '#1E293B' : '#E2E8F0';
        const textCol = isDark ? '#CBD5E1' : '#334155';
        const mutedCol = isDark ? '#94A3B8' : '#64748B';
        const chipsHtml = leg.visibleItems
          .map((item) => {
            let swatch = '';
            if (item.kind === 'edge' || (item.kind === 'custom' && item.flow_type)) {
              const stroke = item.color || (isDark ? '#94A3B8' : '#64748B');
              const dash =
                item.flow_type === 'dashed'
                  ? 'stroke-dasharray="4 2.5"'
                  : item.flow_type === 'dotted'
                  ? 'stroke-dasharray="1.5 2"'
                  : '';
              swatch = `<svg width="24" height="10" viewBox="0 0 24 10" style="flex-shrink:0;"><line x1="1" y1="5" x2="18" y2="5" stroke="${stroke}" stroke-width="2" ${dash} stroke-linecap="round"/><polygon points="17,2 23,5 17,8" fill="${stroke}"/></svg>`;
            } else if (item.kind === 'symbol' && item.symbol && item.symbol !== 'none') {
              const defaultSymColors: Record<string, string> = {
                bot: '#3B82F6',
                check: '#F59E0B',
                'user-action': '#8B5CF6',
                timer: '#06B6D4',
              };
              const symColor = item.color || defaultSymColors[item.symbol] || '#3B82F6';
              swatch = `<span style="width:18px;height:18px;border-radius:4px;display:inline-flex;align-items:center;justify-content:center;background:${symColor}${isDark ? '2B' : '20'};border:1px solid ${symColor}${isDark ? '66' : '50'};color:${symColor};flex-shrink:0;">${this.getSymbolSvg(item.symbol, 11)}</span>`;
            } else if (item.kind === 'node') {
              const isStorage = item.node_kind === 'storage';
              const kindBg = isStorage ? '#0284C7' : '#7C3AED';
              swatch = `<span style="width:16px;height:16px;border-radius:9999px;display:inline-flex;align-items:center;justify-content:center;background:${kindBg};color:#FFFFFF;flex-shrink:0;">${this.getSpecialIconSvg(isStorage ? 'storage' : 'mediator', 9)}</span>`;
            } else {
              swatch = `<span style="width:10px;height:10px;border-radius:9999px;display:inline-block;background:${item.color || '#3B82F6'};flex-shrink:0;"></span>`;
            }
            return `<span style="display:inline-flex;align-items:center;gap:6px;white-space:nowrap;">${swatch}<span style="font-weight:500;">${this.escapeXml(item.label)}</span></span>`;
          })
          .join('');

        return `
        <foreignObject x="${leg.x}" y="${leg.y}" width="${Math.max(400, leg.width)}" height="${leg.height + 6}" style="overflow: visible;">
          <div xmlns="http://www.w3.org/1999/xhtml" style="display:flex;align-items:center;height:32px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
            <div style="display:inline-flex;align-items:center;gap:10px;padding:4px 10px;border-radius:8px;border:1px solid ${border};background:${bg};color:${textCol};font-size:11px;max-width:100%;overflow:hidden;">
              <span style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:${mutedCol};white-space:nowrap;">Legend</span>
              <span style="width:1px;height:14px;background:${border};flex-shrink:0;"></span>
              <div style="display:inline-flex;align-items:center;gap:12px;">${chipsHtml}</div>
            </div>
          </div>
        </foreignObject>`;
      })
      .join('\n');

    // Arrow marker colors matching canvas exactly
    const arrowNormalFill = isDark ? '#94A3B8' : '#64748B';
    const arrowMacroFill = isDark ? '#818CF8' : '#6366F1';

    const modeBadge = isDark
      ? '<span class="badge">Dark Mode + Glow</span>'
      : '<span class="badge">Light Mode</span>';
    const aioBadge =
      schema.diagram_mode === 'aio'
        ? '<span class="badge">AIO Mode (1 Lane)</span>'
        : '';

    const exportWidth = capturedCanvas ? capturedCanvas.width : layout!.canvasWidth;
    const exportHeight = capturedCanvas ? capturedCanvas.height : layout!.canvasHeight;
    const inlinedCanvasStyleBlock = capturedCanvas?.inlinedCss
      ? `<style>\n${capturedCanvas.inlinedCss}\n  </style>`
      : '';
    const svgContentMarkup = capturedCanvas
      ? capturedCanvas.svgMarkup
      : `<svg id="diagram-svg" width="${exportWidth}" height="${exportHeight}" viewBox="0 0 ${exportWidth} ${exportHeight}" style="background: ${palette.svgBg};">
        <defs>
          <marker id="arrow-normal" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
            <path d="M 0 1 L 7 4 L 0 7 z" fill="${arrowNormalFill}" />
          </marker>
          <marker id="arrow-macro" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
            <path d="M 0 1 L 7 4 L 0 7 z" fill="${arrowMacroFill}" />
          </marker>
          ${isDark ? `
          <pattern id="canvas-grid" width="24" height="24" patternUnits="userSpaceOnUse">
            <circle cx="12" cy="12" r="0.75" fill="#1E293B" opacity="0.5" />
          </pattern>` : `
          <pattern id="canvas-grid" width="24" height="24" patternUnits="userSpaceOnUse">
            <circle cx="12" cy="12" r="0.75" fill="#CBD5E1" opacity="0.4" />
          </pattern>`}
        </defs>
        <rect width="100%" height="100%" fill="url(#canvas-grid)" />
        ${diagramHeadersSvg}
        ${lanesSvg}
        ${framesSvg}
        ${edgesSvg}
        ${nodesSvg}
        ${legendsSvg}
      </svg>`;

    const htmlContent = `<!DOCTYPE html>
<html lang="vi" class="${isDark ? 'dark' : ''}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'none'; font-src 'self';">
  <title>${this.escapeXml(projectName)} — Wode Diagram</title>
  ${inlinedCanvasStyleBlock}
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: ${palette.bodyBg}; color: ${palette.headerText}; overflow: hidden; height: 100vh; display: flex; flex-direction: column; }
    header { background: ${palette.headerBg}; border-bottom: 1px solid ${palette.headerBorder}; padding: 10px 20px; display: flex; align-items: center; justify-content: space-between; height: 48px; z-index: 10; flex-shrink: 0; }
    .title { font-weight: 700; font-size: 15px; color: ${palette.headerText}; }
    .badge { background: ${palette.badgeBg}; color: ${palette.badgeText}; font-size: 11px; padding: 2px 8px; border-radius: 9999px; font-weight: 600; margin-left: 8px; }
    
    #viewport {
      flex: 1;
      position: relative;
      overflow: hidden;
      cursor: grab;
      user-select: none;
      -webkit-user-select: none;
      background: ${palette.bodyBg};
    }
    #viewport:active {
      cursor: grabbing;
    }
    
    #diagram-wrapper {
      position: absolute;
      top: 0;
      left: 0;
      transform-origin: 0 0;
      will-change: transform;
      background: ${palette.cardBgMain};
      border-radius: 12px;
      border: 1px solid ${palette.cardBorderMain};
      box-shadow: 0 4px 24px -2px rgba(0,0,0,0.18);
      padding: 20px;
    }
    
    svg { display: block; overflow: visible; }
    foreignObject { overflow: hidden; }

    /* Floating Zoom Controls Bar */
    .zoom-toolbar {
      position: absolute;
      bottom: 24px;
      right: 24px;
      display: flex;
      align-items: center;
      gap: 3px;
      background: ${isDark ? 'rgba(30, 41, 59, 0.88)' : 'rgba(255, 255, 255, 0.92)'};
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      border: 1px solid ${isDark ? 'rgba(51, 65, 85, 0.8)' : 'rgba(226, 232, 240, 0.9)'};
      border-radius: 28px;
      padding: 4px 8px;
      box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.25);
      z-index: 20;
    }

    .zoom-btn {
      background: transparent;
      border: none;
      color: ${isDark ? '#F1F5F9' : '#334155'};
      width: 30px;
      height: 30px;
      border-radius: 50%;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: background 0.15s ease, transform 0.1s ease;
    }
    .zoom-btn:hover {
      background: ${isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.08)'};
      color: ${isDark ? '#FFFFFF' : '#0F172A'};
    }
    .zoom-btn:active {
      transform: scale(0.92);
    }
    .zoom-label {
      font-size: 12px;
      font-weight: 700;
      color: ${isDark ? '#CBD5E1' : '#475569'};
      min-width: 48px;
      text-align: center;
      cursor: pointer;
      padding: 4px 6px;
      border-radius: 6px;
      transition: background 0.15s ease;
    }
    .zoom-label:hover {
      background: ${isDark ? 'rgba(255, 255, 255, 0.1)' : 'rgba(0, 0, 0, 0.06)'};
    }
    .zoom-divider {
      width: 1px;
      height: 16px;
      background: ${isDark ? 'rgba(255, 255, 255, 0.15)' : 'rgba(0, 0, 0, 0.1)'};
      margin: 0 3px;
    }
    .zoom-hint {
      position: absolute;
      bottom: 24px;
      left: 24px;
      font-size: 11px;
      color: ${isDark ? '#94A3B8' : '#64748B'};
      background: ${isDark ? 'rgba(15, 23, 42, 0.75)' : 'rgba(255, 255, 255, 0.85)'};
      backdrop-filter: blur(8px);
      padding: 5px 12px;
      border-radius: 20px;
      pointer-events: none;
      border: 1px solid ${isDark ? 'rgba(51, 65, 85, 0.4)' : 'rgba(226, 232, 240, 0.6)'};
      z-index: 10;
    }

    /* Split Workspace + Non-Obscuring Right Review Comments Rail & Drawer */
    .workspace {
      flex: 1;
      display: flex;
      flex-direction: row;
      min-height: 0;
      overflow: hidden;
      width: 100%;
    }
    .header-actions {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .hdr-btn {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 5px 11px;
      border-radius: 7px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      border: 1px solid ${isDark ? '#334155' : '#CBD5E1'};
      background: ${isDark ? '#1E293B' : '#F8FAFC'};
      color: ${isDark ? '#E2E8F0' : '#334155'};
      transition: background 0.15s ease, border-color 0.15s ease;
    }
    .hdr-btn:hover {
      background: ${isDark ? '#334155' : '#E2E8F0'};
    }
    .hdr-btn-primary {
      background: #2563EB;
      border-color: #3B82F6;
      color: #FFFFFF;
    }
    .hdr-btn-primary:hover {
      background: #1D4ED8;
    }
    .unsaved-dot {
      width: 7px;
      height: 7px;
      border-radius: 9999px;
      background: #F59E0B;
      display: none;
    }
    .unsaved-dot.visible {
      display: inline-block;
    }

    .comments-drawer {
      width: 0;
      overflow: hidden;
      flex-shrink: 0;
      background: ${isDark ? '#0F172A' : '#FFFFFF'};
      border-left: 0 solid ${isDark ? '#1E293B' : '#E2E8F0'};
      display: flex;
      flex-direction: column;
      transition: width 0.2s ease;
      z-index: 15;
    }
    .comments-drawer.open {
      width: 350px;
      border-left-width: 1px;
    }
    .drawer-header {
      padding: 12px 14px;
      border-bottom: 1px solid ${isDark ? '#1E293B' : '#E2E8F0'};
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      min-width: 350px;
    }
    .drawer-title {
      font-size: 13px;
      font-weight: 700;
      color: ${isDark ? '#F1F5F9' : '#0F172A'};
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .drawer-filter-bar {
      padding: 8px 12px;
      border-bottom: 1px solid ${isDark ? '#1E293B' : '#E2E8F0'};
      display: flex;
      gap: 6px;
      overflow-x: auto;
      min-width: 350px;
      flex-shrink: 0;
    }
    .filter-pill {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 4px 9px;
      border-radius: 9999px;
      font-size: 11px;
      font-weight: 600;
      white-space: nowrap;
      cursor: pointer;
      border: 1px solid ${isDark ? '#334155' : '#CBD5E1'};
      background: ${isDark ? '#1E293B' : '#F8FAFC'};
      color: ${isDark ? '#CBD5E1' : '#475569'};
    }
    .filter-pill.active {
      background: ${isDark ? 'rgba(37, 99, 235, 0.22)' : '#EFF6FF'};
      border-color: #3B82F6;
      color: ${isDark ? '#93C5FD' : '#1D4ED8'};
    }
    .drawer-list {
      flex: 1;
      overflow-y: auto;
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 10px;
      min-width: 350px;
    }
    .comment-card {
      border-radius: 10px;
      border: 1px solid ${isDark ? '#1E293B' : '#E2E8F0'};
      background: ${isDark ? '#131D31' : '#F8FAFC'};
      padding: 10px 11px;
      display: flex;
      flex-direction: column;
      gap: 7px;
    }
    .comment-card.resolved {
      opacity: 0.65;
    }
    .comment-source-btn {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      align-self: flex-start;
      padding: 2px 8px;
      border-radius: 6px;
      font-size: 10px;
      font-weight: 700;
      cursor: pointer;
      border: 1px solid ${isDark ? 'rgba(59,130,246,0.35)' : '#BFDBFE'};
      background: ${isDark ? 'rgba(59,130,246,0.14)' : '#EFF6FF'};
      color: ${isDark ? '#93C5FD' : '#1D4ED8'};
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .comment-meta {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      font-size: 11px;
      color: ${isDark ? '#94A3B8' : '#64748B'};
    }
    .comment-author {
      font-weight: 700;
      color: ${isDark ? '#E2E8F0' : '#1E293B'};
    }
    .comment-body {
      font-size: 12px;
      line-height: 1.45;
      color: ${isDark ? '#E2E8F0' : '#1E293B'};
      white-space: pre-wrap;
      word-break: break-word;
    }
    .comment-actions {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 11px;
    }
    .comment-act-btn {
      background: transparent;
      border: none;
      padding: 2px 5px;
      border-radius: 4px;
      cursor: pointer;
      color: ${isDark ? '#94A3B8' : '#64748B'};
      font-size: 11px;
      font-weight: 600;
    }
    .comment-act-btn:hover {
      background: ${isDark ? '#1E293B' : '#E2E8F0'};
      color: ${isDark ? '#F1F5F9' : '#0F172A'};
    }
    .reply-box {
      border-left: 2px solid ${isDark ? '#334155' : '#CBD5E1'};
      padding-left: 8px;
      margin-top: 4px;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .reply-item {
      font-size: 11px;
      line-height: 1.4;
      color: ${isDark ? '#CBD5E1' : '#334155'};
    }
    .drawer-composer {
      padding: 12px;
      border-top: 1px solid ${isDark ? '#1E293B' : '#E2E8F0'};
      background: ${isDark ? '#0B1120' : '#F8FAFC'};
      display: flex;
      flex-direction: column;
      gap: 7px;
      min-width: 350px;
      flex-shrink: 0;
    }
    .drawer-input, .drawer-select, .drawer-textarea {
      width: 100%;
      border-radius: 7px;
      border: 1px solid ${isDark ? '#334155' : '#CBD5E1'};
      background: ${isDark ? '#1E293B' : '#FFFFFF'};
      color: ${isDark ? '#F1F5F9' : '#0F172A'};
      padding: 6px 9px;
      font-size: 12px;
      font-family: inherit;
      outline: none;
    }
    .drawer-input:focus, .drawer-select:focus, .drawer-textarea:focus {
      border-color: #3B82F6;
    }

    /* Right-side Minimize Rail */
    .comments-rail {
      width: 52px;
      flex-shrink: 0;
      background: ${isDark ? '#0F172A' : '#FFFFFF'};
      border-left: 1px solid ${isDark ? '#1E293B' : '#E2E8F0'};
      display: flex;
      flex-direction: column;
      align-items: center;
      padding: 10px 5px;
      gap: 8px;
      overflow-y: auto;
      z-index: 16;
    }
    .rail-toggle-btn {
      width: 38px;
      height: 36px;
      border-radius: 9px;
      border: 1px solid ${isDark ? '#334155' : '#CBD5E1'};
      background: ${isDark ? '#1E293B' : '#F8FAFC'};
      color: ${isDark ? '#E2E8F0' : '#334155'};
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      position: relative;
      font-size: 15px;
    }
    .rail-toggle-btn:hover {
      border-color: #3B82F6;
      color: #3B82F6;
    }
    .rail-divider {
      width: 24px;
      height: 1px;
      background: ${isDark ? '#1E293B' : '#E2E8F0'};
    }
    .rail-diag-btn {
      width: 40px;
      min-height: 36px;
      padding: 4px 2px;
      border-radius: 9px;
      border: 1px solid ${isDark ? '#1E293B' : '#E2E8F0'};
      background: ${isDark ? '#131D31' : '#F8FAFC'};
      color: ${isDark ? '#94A3B8' : '#64748B'};
      cursor: pointer;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 2px;
      position: relative;
      font-size: 11px;
      font-weight: 700;
      transition: all 0.15s ease;
    }
    .rail-diag-btn.has-comments {
      border-color: ${isDark ? 'rgba(59,130,246,0.45)' : '#93C5FD'};
      background: ${isDark ? 'rgba(37,99,235,0.16)' : '#EFF6FF'};
      color: ${isDark ? '#93C5FD' : '#1D4ED8'};
    }
    .rail-diag-btn.active {
      border-color: #3B82F6;
      box-shadow: 0 0 0 2px rgba(59,130,246,0.28);
    }
    .rail-count {
      font-size: 9px;
      line-height: 1;
      padding: 2px 5px;
      border-radius: 9999px;
      background: #2563EB;
      color: #FFFFFF;
      font-weight: 700;
    }
    .rail-count.amber {
      background: #D97706;
    }
    .save-toast {
      position: fixed;
      top: 58px;
      right: 66px;
      padding: 7px 14px;
      border-radius: 8px;
      background: ${isDark ? '#065F46' : '#ECFDF5'};
      border: 1px solid ${isDark ? '#10B981' : '#6EE7B7'};
      color: ${isDark ? '#ECFDF5' : '#065F46'};
      font-size: 12px;
      font-weight: 600;
      box-shadow: 0 8px 20px rgba(0,0,0,0.25);
      z-index: 50;
      display: none;
    }
    .save-toast.show {
      display: block;
    }
  </style>
</head>
<body>
  <header>
    <div style="display: flex; align-items: center;">
      <span class="title">${this.escapeXml(projectName)}</span>
      ${aioBadge}
      ${modeBadge}
    </div>
    <div class="header-actions">
      <button type="button" class="hdr-btn" id="hdr-comments-btn" title="Mở / Thu gọn bảng Comment">
        <span>💬 Comments</span>
        <span id="hdr-comments-count" style="opacity:0.8;">(0)</span>
      </button>
      <button type="button" class="hdr-btn hdr-btn-primary" id="hdr-save-html-btn" title="Lưu file HTML kèm toàn bộ comment để gửi cho người khác">
        <span class="unsaved-dot" id="unsaved-dot"></span>
        <span>💾 Lưu file (.html)</span>
      </button>
      <div style="font-size: 12px; color: ${palette.nodeLabel}; margin-left: 6px;">
        Xuất từ <strong>Wode</strong> • ${new Date().toLocaleDateString('vi-VN')}
      </div>
    </div>
  </header>
  <div id="save-toast" class="save-toast"></div>
  <div class="workspace">
    <main id="viewport">
      <div id="diagram-wrapper">
        ${svgContentMarkup}
      </div>

      <!-- Floating Zoom Controls Bar -->
      <div class="zoom-toolbar">
        <button class="zoom-btn" id="zoom-out-btn" title="Thu nhỏ (-)">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="5" y1="12" x2="19" y2="12"/></svg>
        </button>
        <span class="zoom-label" id="zoom-label" title="Nhấp để đặt lại 100% (Phím 0)">100%</span>
        <button class="zoom-btn" id="zoom-in-btn" title="Phóng to (+)">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
        </button>
        <div class="zoom-divider"></div>
        <button class="zoom-btn" id="zoom-fit-btn" title="Phóng vừa màn hình (Phím F)">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/></svg>
        </button>
      </div>

      <div class="zoom-hint">
        Cuộn chuột để Zoom • Kéo để Di chuyển • Phím F: Fit màn hình
      </div>
    </main>

    <!-- Non-overlapping Side-by-Side Review Comments Drawer -->
    <aside id="comments-drawer" class="comments-drawer" aria-label="Review Comments">
      <div class="drawer-header">
        <div class="drawer-title">
          <span>💬 Review Comments</span>
          <span id="drawer-total-badge" style="font-size:11px;font-weight:600;opacity:0.75;">(0)</span>
        </div>
        <button type="button" class="hdr-btn" id="drawer-minimize-btn" style="padding:3px 8px;font-size:11px;" title="Thu gọn sang cạnh phải">Thu gọn »</button>
      </div>
      <div id="comment-filter-tabs" class="drawer-filter-bar"></div>
      <div id="comments-list" class="drawer-list"></div>
      <form id="comment-form" class="drawer-composer">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
          <label for="comment-diagram-select" style="font-size:11px;font-weight:700;color:${isDark ? '#94A3B8' : '#64748B'};white-space:nowrap;">Thuộc sơ đồ:</label>
          <select id="comment-diagram-select" class="drawer-select" style="flex:1;"></select>
        </div>
        <input id="comment-author-input" class="drawer-input" type="text" placeholder="Tên bạn (VD: Minh / Reviewer)" />
        <textarea id="comment-text-input" class="drawer-textarea" rows="2" placeholder="Nhập comment cho sơ đồ đã chọn... (Ctrl+Enter gửi)"></textarea>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
          <button type="submit" class="hdr-btn hdr-btn-primary" style="flex:1;justify-content:center;">+ Thêm Comment</button>
        </div>
      </form>
    </aside>

    <!-- Right-side Minimize Rail showing per-diagram comment counts -->
    <aside id="comments-rail" class="comments-rail" aria-label="Comments Minimize Bar">
      <button type="button" class="rail-toggle-btn" id="rail-toggle-btn" title="Mở / Thu gọn Review Comments">
        💬
      </button>
      <div class="rail-divider"></div>
      <div id="comments-rail-items" style="display:flex;flex-direction:column;align-items:center;gap:6px;width:100%;"></div>
    </aside>
  </div>

  <!-- Interactive Pan & Zoom Engine -->
  <script>
    (function() {
      const viewport = document.getElementById('viewport');
      const wrapper = document.getElementById('diagram-wrapper');
      const zoomInBtn = document.getElementById('zoom-in-btn');
      const zoomOutBtn = document.getElementById('zoom-out-btn');
      const zoomLabel = document.getElementById('zoom-label');
      const zoomFitBtn = document.getElementById('zoom-fit-btn');

      const diagW = ${exportWidth};
      const diagH = ${exportHeight};

      let zoom = 1;
      let panX = 40;
      let panY = 40;
      let isPanning = false;
      let startX = 0;
      let startY = 0;

      // Viewport bounds clamping: prevents diagram from being lost off-screen
      function clampPan(newPanX, newPanY, currentZoom) {
        const vpW = viewport.clientWidth;
        const vpH = viewport.clientHeight;
        const totalW = (diagW + 40) * currentZoom;
        const totalH = (diagH + 40) * currentZoom;

        // Viewport padding limits (diagram remains comfortably visible inside view)
        const padX = Math.max(60, Math.min(200, vpW * 0.15));
        const padY = Math.max(40, Math.min(150, vpH * 0.15));

        let minX, maxX;
        if (totalW >= vpW) {
          // Diagram is wider than viewport
          minX = vpW - totalW - padX;
          maxX = padX;
        } else {
          // Diagram is narrower than viewport: keep centered within boundary margins
          const centerX = (vpW - totalW) / 2;
          minX = Math.min(padX, centerX - padX);
          maxX = Math.max(vpW - totalW - padX, centerX + padX);
        }

        let minY, maxY;
        if (totalH >= vpH) {
          // Diagram is taller than viewport
          minY = vpH - totalH - padY;
          maxY = padY;
        } else {
          // Diagram is shorter than viewport
          const centerY = (vpH - totalH) / 2;
          minY = Math.min(padY, centerY - padY);
          maxY = Math.max(vpH - totalH - padY, centerY + padY);
        }

        return {
          x: Math.round(Math.max(minX, Math.min(maxX, newPanX))),
          y: Math.round(Math.max(minY, Math.min(maxY, newPanY))),
        };
      }

      function updateTransform() {
        const clamped = clampPan(panX, panY, zoom);
        panX = clamped.x;
        panY = clamped.y;
        wrapper.style.transform = 'translate(' + panX + 'px, ' + panY + 'px) scale(' + zoom + ')';
        if (zoomLabel) {
          zoomLabel.textContent = Math.round(zoom * 100) + '%';
        }
      }

      function setZoom(newZoom, centerX, centerY) {
        const clampedZoom = Math.min(Math.max(newZoom, 0.15), 3.5);
        const rect = viewport.getBoundingClientRect();
        const cx = centerX !== undefined ? centerX : rect.width / 2;
        const cy = centerY !== undefined ? centerY : rect.height / 2;

        panX = cx - (cx - panX) * (clampedZoom / zoom);
        panY = cy - (cy - panY) * (clampedZoom / zoom);
        zoom = clampedZoom;
        updateTransform();
      }

      function fitToScreen() {
        const vpW = viewport.clientWidth - 80;
        const vpH = viewport.clientHeight - 80;
        if (vpW <= 0 || vpH <= 0) return;

        const totalW = diagW + 40;
        const totalH = diagH + 40;
        const scale = Math.min(vpW / totalW, vpH / totalH, 1.2);
        zoom = Math.max(0.18, scale);
        panX = Math.round((viewport.clientWidth - totalW * zoom) / 2);
        panY = Math.max(30, Math.round((viewport.clientHeight - totalH * zoom) / 2));
        updateTransform();
      }

      function resetZoom() {
        zoom = 1;
        const totalW = diagW + 40;
        const totalH = diagH + 40;
        panX = Math.max(30, Math.round((viewport.clientWidth - totalW) / 2));
        panY = Math.max(30, Math.round((viewport.clientHeight - totalH) / 2));
        updateTransform();
      }

      zoomInBtn.addEventListener('click', function() { setZoom(zoom * 1.25); });
      zoomOutBtn.addEventListener('click', function() { setZoom(zoom / 1.25); });
      zoomLabel.addEventListener('click', resetZoom);
      zoomFitBtn.addEventListener('click', fitToScreen);

      viewport.addEventListener('wheel', function(e) {
        e.preventDefault();
        const rect = viewport.getBoundingClientRect();
        const mouseX = e.clientX - rect.left;
        const mouseY = e.clientY - rect.top;
        const factor = e.deltaY < 0 ? 1.15 : 0.87;
        setZoom(zoom * factor, mouseX, mouseY);
      }, { passive: false });

      viewport.addEventListener('mousedown', function(e) {
        if (e.button === 0 || e.button === 1) {
          isPanning = true;
          startX = e.clientX - panX;
          startY = e.clientY - panY;
        }
      });

      window.addEventListener('mousemove', function(e) {
        if (!isPanning) return;
        const rawX = e.clientX - startX;
        const rawY = e.clientY - startY;
        const clamped = clampPan(rawX, rawY, zoom);
        panX = clamped.x;
        panY = clamped.y;
        startX = e.clientX - panX;
        startY = e.clientY - panY;
        wrapper.style.transform = 'translate(' + panX + 'px, ' + panY + 'px) scale(' + zoom + ')';
        if (zoomLabel) {
          zoomLabel.textContent = Math.round(zoom * 100) + '%';
        }
      });

      window.addEventListener('mouseup', function() {
        isPanning = false;
      });

      window.addEventListener('resize', function() {
        updateTransform();
      });

      // Touch pinch & pan
      let touchStartDist = 0;
      let touchStartZoom = 1;
      viewport.addEventListener('touchstart', function(e) {
        if (e.touches.length === 2) {
          touchStartDist = Math.hypot(
            e.touches[0].clientX - e.touches[1].clientX,
            e.touches[0].clientY - e.touches[1].clientY
          );
          touchStartZoom = zoom;
        } else if (e.touches.length === 1) {
          isPanning = true;
          startX = e.touches[0].clientX - panX;
          startY = e.touches[0].clientY - panY;
        }
      });

      viewport.addEventListener('touchmove', function(e) {
        if (e.touches.length === 2 && touchStartDist > 0) {
          e.preventDefault();
          const dist = Math.hypot(
            e.touches[0].clientX - e.touches[1].clientX,
            e.touches[0].clientY - e.touches[1].clientY
          );
          const factor = dist / touchStartDist;
          zoom = Math.min(Math.max(touchStartZoom * factor, 0.15), 3.5);
          updateTransform();
        } else if (e.touches.length === 1 && isPanning) {
          const rawX = e.touches[0].clientX - startX;
          const rawY = e.touches[0].clientY - startY;
          const clamped = clampPan(rawX, rawY, zoom);
          panX = clamped.x;
          panY = clamped.y;
          startX = e.touches[0].clientX - panX;
          startY = e.touches[0].clientY - panY;
          wrapper.style.transform = 'translate(' + panX + 'px, ' + panY + 'px) scale(' + zoom + ')';
        }
      }, { passive: false });

      viewport.addEventListener('touchend', function() {
        isPanning = false;
        touchStartDist = 0;
      });

      window.addEventListener('keydown', function(e) {
        if (e.target && ['INPUT', 'TEXTAREA'].includes(e.target.tagName)) return;
        if (e.key === '=' || e.key === '+') {
          e.preventDefault();
          setZoom(zoom * 1.25);
        } else if (e.key === '-' || e.key === '_') {
          e.preventDefault();
          setZoom(zoom / 1.25);
        } else if (e.key === '0') {
          e.preventDefault();
          resetZoom();
        } else if (e.key.toLowerCase() === 'f') {
          e.preventDefault();
          fitToScreen();
        }
      });

      // Initial layout: fit to screen if large, else center
      if (diagW > (window.innerWidth - 80)) {
        fitToScreen();
      } else {
        resetZoom();
      }

      // Expose pan helper so clicking a diagram comment focuses that diagram without obscuring it
      window.__wodeScrollToDiagramY = function(targetY) {
        if (typeof targetY !== 'number' || isNaN(targetY)) return;
        const clamped = clampPan(panX, 32 - targetY * zoom, zoom);
        panX = clamped.x;
        panY = clamped.y;
        updateTransform();
      };
      window.__wodeRefreshViewport = function() {
        const clamped = clampPan(panX, panY, zoom);
        panX = clamped.x;
        panY = clamped.y;
        updateTransform();
      };
    })();
  </script>

  <!-- Embedded Review Comments Store (Persisted inside saved .html file) -->
  <script id="wode-review-comments" type="application/json">
{
  "version": 1,
  "updatedAt": "",
  "comments": []
}
  </script>

  <!-- Offline Per-Diagram Review Comments Engine -->
  <script>
    (function() {
      const commentsScript = document.getElementById('wode-review-comments');
      const sourceScript = document.getElementById('workflow-source-data');
      const drawerEl = document.getElementById('comments-drawer');
      const railItemsEl = document.getElementById('comments-rail-items');
      const railToggleBtn = document.getElementById('rail-toggle-btn');
      const hdrCommentsBtn = document.getElementById('hdr-comments-btn');
      const hdrCommentsCount = document.getElementById('hdr-comments-count');
      const hdrSaveBtn = document.getElementById('hdr-save-html-btn');
      const unsavedDot = document.getElementById('unsaved-dot');
      const drawerMinBtn = document.getElementById('drawer-minimize-btn');
      const drawerTotalBadge = document.getElementById('drawer-total-badge');
      const filterTabsEl = document.getElementById('comment-filter-tabs');
      const listEl = document.getElementById('comments-list');
      const formEl = document.getElementById('comment-form');
      const diagSelectEl = document.getElementById('comment-diagram-select');
      const authorInputEl = document.getElementById('comment-author-input');
      const textInputEl = document.getElementById('comment-text-input');
      const saveToastEl = document.getElementById('save-toast');

      function esc(str) {
        return String(str || '').replace(/[&<>"']/g, function(ch) {
          return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
        });
      }

      // Discover diagrams directly from SVG header banners (accurate Y coordinates), fallback to schema JSON
      function loadDiagrams() {
        const out = [];
        const headers = document.querySelectorAll('[data-diagram-header="true"]');
        headers.forEach(function(el) {
          const id = el.getAttribute('data-diagram-id') || '';
          const order = Number(el.getAttribute('data-diagram-order')) || (out.length + 1);
          const title = el.getAttribute('data-diagram-title') || ('Diagram ' + order);
          const y = Number(el.getAttribute('data-diagram-y')) || 24;
          if (id) out.push({ id: id, order: order, title: title, y: y });
        });
        if (out.length > 0) return out.sort(function(a, b) { return a.order - b.order; });

        try {
          const schema = JSON.parse((sourceScript && sourceScript.textContent) || '{}');
          if (Array.isArray(schema.diagrams) && schema.diagrams.length > 0) {
            return schema.diagrams
              .slice()
              .sort(function(a, b) { return (a.order || 1) - (b.order || 1); })
              .map(function(d, idx) {
                return { id: d.id, order: d.order || (idx + 1), title: d.title || ('Diagram ' + (idx + 1)), y: 24 };
              });
          }
          const name = (schema.metadata && schema.metadata.project_name) || 'Workflow Diagram';
          return [{ id: 'diag_1', order: 1, title: name, y: 24 }];
        } catch (e) {
          return [{ id: 'diag_1', order: 1, title: 'Workflow Diagram', y: 24 }];
        }
      }

      const diagrams = loadDiagrams();
      let embeddedState = { version: 1, updatedAt: '', comments: [] };
      try {
        const parsed = JSON.parse((commentsScript && commentsScript.textContent) || '{}');
        if (Array.isArray(parsed.comments)) {
          embeddedState = { version: 1, updatedAt: parsed.updatedAt || '', comments: parsed.comments };
        }
      } catch (e) {}

      let comments = embeddedState.comments.slice();
      let activeFilterDiagId = 'all';
      let isOpen = false;
      let isDirty = false;
      let editingCommentId = null;
      let replyingToId = null;

      try {
        const savedAuthor = localStorage.getItem('wode_reviewer_name');
        if (savedAuthor && authorInputEl) authorInputEl.value = savedAuthor;
      } catch (e) {}

      function findDiagram(diagId) {
        return diagrams.find(function(d) { return d.id === diagId; }) || diagrams[0];
      }

      function markDirty(val) {
        isDirty = val;
        if (unsavedDot) unsavedDot.classList.toggle('visible', !!val);
      }

      function showToast(msg) {
        if (!saveToastEl) return;
        saveToastEl.textContent = msg;
        saveToastEl.classList.add('show');
        clearTimeout(window.__wodeToastTimer);
        window.__wodeToastTimer = setTimeout(function() {
          saveToastEl.classList.remove('show');
        }, 2800);
      }

      function refreshViewportAfterLayout() {
        setTimeout(function() {
          if (typeof window.__wodeRefreshViewport === 'function') {
            window.__wodeRefreshViewport();
          }
        }, 220);
      }

      function setDrawerOpen(open) {
        isOpen = open;
        if (drawerEl) drawerEl.classList.toggle('open', open);
        refreshViewportAfterLayout();
      }

      function openForDiagram(diagId) {
        activeFilterDiagId = diagId || 'all';
        if (diagId && diagId !== 'all' && diagSelectEl) {
          diagSelectEl.value = diagId;
        }
        setDrawerOpen(true);
        if (diagId && diagId !== 'all') {
          const d = findDiagram(diagId);
          if (d && typeof window.__wodeScrollToDiagramY === 'function') {
            setTimeout(function() { window.__wodeScrollToDiagramY(d.y); }, 50);
          }
        }
        renderAll();
      }

      function populateDiagramSelect() {
        if (!diagSelectEl) return;
        const currentVal = diagSelectEl.value;
        diagSelectEl.innerHTML = diagrams.map(function(d) {
          return '<option value="' + esc(d.id) + '">#' + d.order + ' · ' + esc(d.title) + '</option>';
        }).join('');
        if (activeFilterDiagId !== 'all' && diagrams.some(function(d) { return d.id === activeFilterDiagId; })) {
          diagSelectEl.value = activeFilterDiagId;
        } else if (currentVal && diagrams.some(function(d) { return d.id === currentVal; })) {
          diagSelectEl.value = currentVal;
        }
      }

      function countForDiagram(diagId) {
        let total = 0;
        let open = 0;
        comments.forEach(function(c) {
          if (c.diagramId === diagId) {
            total++;
            if (!c.resolved) open++;
          }
        });
        return { total: total, open: open };
      }

      function renderRail() {
        if (!railItemsEl) return;
        const openTotal = comments.filter(function(c) { return !c.resolved; }).length;
        if (hdrCommentsCount) hdrCommentsCount.textContent = '(' + openTotal + '/' + comments.length + ')';
        if (drawerTotalBadge) drawerTotalBadge.textContent = '(' + comments.length + ')';

        railItemsEl.innerHTML = diagrams.map(function(d) {
          const counts = countForDiagram(d.id);
          const hasAny = counts.total > 0;
          const isActive = isOpen && activeFilterDiagId === d.id;
          const cls = 'rail-diag-btn' + (hasAny ? ' has-comments' : '') + (isActive ? ' active' : '');
          const badge = hasAny
            ? '<span class="rail-count' + (counts.open > 0 ? ' amber' : '') + '">' + (counts.open > 0 ? counts.open : '✓') + '</span>'
            : '';
          const title = '#' + d.order + ' ' + d.title + ' (' + counts.open + ' mở / ' + counts.total + ' comment)';
          return '<button type="button" class="' + cls + '" data-rail-diag="' + esc(d.id) + '" title="' + esc(title) + '">' +
            '<span>#' + d.order + '</span>' + badge +
          '</button>';
        }).join('');

        railItemsEl.querySelectorAll('[data-rail-diag]').forEach(function(btn) {
          btn.addEventListener('click', function() {
            const targetId = btn.getAttribute('data-rail-diag');
            if (isOpen && activeFilterDiagId === targetId) {
              setDrawerOpen(false);
              renderRail();
            } else {
              openForDiagram(targetId);
            }
          });
        });
      }

      function renderFilterTabs() {
        if (!filterTabsEl) return;
        const tabsHtml = [
          '<button type="button" class="filter-pill' + (activeFilterDiagId === 'all' ? ' active' : '') + '" data-filter-diag="all">Tất cả (' + comments.length + ')</button>'
        ];
        diagrams.forEach(function(d) {
          const counts = countForDiagram(d.id);
          const shortTitle = d.title.length > 18 ? d.title.slice(0, 17) + '…' : d.title;
          tabsHtml.push(
            '<button type="button" class="filter-pill' + (activeFilterDiagId === d.id ? ' active' : '') + '" data-filter-diag="' + esc(d.id) + '" title="' + esc(d.title) + '">#' + d.order + ' ' + esc(shortTitle) + (counts.total > 0 ? ' (' + counts.total + ')' : '') + '</button>'
          );
        });
        filterTabsEl.innerHTML = tabsHtml.join('');
        filterTabsEl.querySelectorAll('[data-filter-diag]').forEach(function(btn) {
          btn.addEventListener('click', function() {
            activeFilterDiagId = btn.getAttribute('data-filter-diag') || 'all';
            if (activeFilterDiagId !== 'all' && diagSelectEl) {
              diagSelectEl.value = activeFilterDiagId;
              const d = findDiagram(activeFilterDiagId);
              if (d && typeof window.__wodeScrollToDiagramY === 'function') {
                window.__wodeScrollToDiagramY(d.y);
              }
            }
            renderAll();
          });
        });
      }

      function renderCommentsList() {
        if (!listEl) return;
        const filtered = activeFilterDiagId === 'all'
          ? comments
          : comments.filter(function(c) { return c.diagramId === activeFilterDiagId; });

        if (filtered.length === 0) {
          const targetLabel = activeFilterDiagId === 'all' ? 'các sơ đồ' : ('sơ đồ #' + findDiagram(activeFilterDiagId).order);
          listEl.innerHTML = '<div style="text-align:center;padding:28px 12px;font-size:12px;opacity:0.65;">Chưa có comment nào cho ' + esc(targetLabel) + '.<br/>Chọn sơ đồ bên dưới để thêm góp ý.</div>';
          return;
        }

        listEl.innerHTML = filtered.map(function(c) {
          const diag = findDiagram(c.diagramId);
          const diagOrder = c.diagramOrder || diag.order;
          const diagTitle = c.diagramTitle || diag.title;
          const replies = Array.isArray(c.replies) ? c.replies : [];

          const bodyHtml = editingCommentId === c.id
            ? '<textarea class="drawer-textarea" data-edit-area="' + esc(c.id) + '" rows="2">' + esc(c.text) + '</textarea>' +
              '<div style="display:flex;gap:6px;margin-top:4px;">' +
                '<button type="button" class="hdr-btn hdr-btn-primary" data-save-edit="' + esc(c.id) + '" style="padding:3px 9px;font-size:11px;">Lưu</button>' +
                '<button type="button" class="hdr-btn" data-cancel-edit="1" style="padding:3px 9px;font-size:11px;">Hủy</button>' +
              '</div>'
            : '<div class="comment-body">' + esc(c.text) + '</div>';

          const repliesHtml = replies.length > 0
            ? '<div class="reply-box">' + replies.map(function(r) {
                return '<div class="reply-item"><strong>' + esc(r.author || 'Reviewer') + ':</strong> ' + esc(r.text) + '</div>';
              }).join('') + '</div>'
            : '';

          const replyFormHtml = replyingToId === c.id
            ? '<div style="display:flex;gap:4px;margin-top:4px;">' +
                '<input type="text" class="drawer-input" data-reply-input="' + esc(c.id) + '" placeholder="Nhập trả lời..." style="font-size:11px;padding:4px 7px;" />' +
                '<button type="button" class="hdr-btn hdr-btn-primary" data-submit-reply="' + esc(c.id) + '" style="padding:3px 8px;font-size:11px;">Gửi</button>' +
              '</div>'
            : '';

          return '<div class="comment-card' + (c.resolved ? ' resolved' : '') + '">' +
            '<button type="button" class="comment-source-btn" data-jump-diag="' + esc(c.diagramId) + '" title="Nhảy tới sơ đồ trên Canvas">#' + diagOrder + ' · ' + esc(diagTitle) + '</button>' +
            '<div class="comment-meta">' +
              '<span class="comment-author">' + esc(c.author || 'Reviewer') + '</span>' +
              '<span>' + esc(c.createdAt || '') + (c.resolved ? ' • ✓ Đã xử lý' : '') + '</span>' +
            '</div>' +
            bodyHtml +
            repliesHtml +
            replyFormHtml +
            '<div class="comment-actions">' +
              '<button type="button" class="comment-act-btn" data-toggle-resolve="' + esc(c.id) + '">' + (c.resolved ? '↺ Mở lại' : '✓ Xong') + '</button>' +
              '<button type="button" class="comment-act-btn" data-start-reply="' + esc(c.id) + '">↳ Trả lời</button>' +
              '<button type="button" class="comment-act-btn" data-start-edit="' + esc(c.id) + '">✎ Sửa</button>' +
              '<button type="button" class="comment-act-btn" data-delete-comment="' + esc(c.id) + '">✕ Xóa</button>' +
            '</div>' +
          '</div>';
        }).join('');

        listEl.querySelectorAll('[data-jump-diag]').forEach(function(btn) {
          btn.addEventListener('click', function() {
            const d = findDiagram(btn.getAttribute('data-jump-diag'));
            if (d && typeof window.__wodeScrollToDiagramY === 'function') {
              window.__wodeScrollToDiagramY(d.y);
            }
          });
        });

        listEl.querySelectorAll('[data-toggle-resolve]').forEach(function(btn) {
          btn.addEventListener('click', function() {
            const id = btn.getAttribute('data-toggle-resolve');
            comments = comments.map(function(c) { return c.id === id ? Object.assign({}, c, { resolved: !c.resolved }) : c; });
            markDirty(true);
            renderAll();
          });
        });

        listEl.querySelectorAll('[data-delete-comment]').forEach(function(btn) {
          btn.addEventListener('click', function() {
            const id = btn.getAttribute('data-delete-comment');
            comments = comments.filter(function(c) { return c.id !== id; });
            markDirty(true);
            renderAll();
          });
        });

        listEl.querySelectorAll('[data-start-edit]').forEach(function(btn) {
          btn.addEventListener('click', function() {
            editingCommentId = btn.getAttribute('data-start-edit');
            renderCommentsList();
          });
        });

        listEl.querySelectorAll('[data-cancel-edit]').forEach(function(btn) {
          btn.addEventListener('click', function() {
            editingCommentId = null;
            renderCommentsList();
          });
        });

        listEl.querySelectorAll('[data-save-edit]').forEach(function(btn) {
          btn.addEventListener('click', function() {
            const id = btn.getAttribute('data-save-edit');
            const area = listEl.querySelector('[data-edit-area="' + id + '"]');
            const nextText = area ? area.value.trim() : '';
            if (nextText) {
              comments = comments.map(function(c) { return c.id === id ? Object.assign({}, c, { text: nextText }) : c; });
              markDirty(true);
            }
            editingCommentId = null;
            renderAll();
          });
        });

        listEl.querySelectorAll('[data-start-reply]').forEach(function(btn) {
          btn.addEventListener('click', function() {
            const id = btn.getAttribute('data-start-reply');
            replyingToId = replyingToId === id ? null : id;
            renderCommentsList();
            const inp = listEl.querySelector('[data-reply-input="' + id + '"]');
            if (inp) inp.focus();
          });
        });

        listEl.querySelectorAll('[data-submit-reply]').forEach(function(btn) {
          btn.addEventListener('click', function() {
            const id = btn.getAttribute('data-submit-reply');
            const inp = listEl.querySelector('[data-reply-input="' + id + '"]');
            const txt = inp ? inp.value.trim() : '';
            if (!txt) return;
            const author = (authorInputEl && authorInputEl.value.trim()) || 'Reviewer';
            comments = comments.map(function(c) {
              if (c.id !== id) return c;
              const nextReplies = (c.replies || []).concat([{ id: 'rep_' + Date.now(), author: author, text: txt }]);
              return Object.assign({}, c, { replies: nextReplies });
            });
            replyingToId = null;
            markDirty(true);
            renderAll();
          });
        });
      }

      function renderAll() {
        populateDiagramSelect();
        renderRail();
        renderFilterTabs();
        renderCommentsList();
      }

      if (formEl) {
        formEl.addEventListener('submit', function(e) {
          e.preventDefault();
          const txt = textInputEl ? textInputEl.value.trim() : '';
          if (!txt) return;
          const diagId = (diagSelectEl && diagSelectEl.value) || diagrams[0].id;
          const diag = findDiagram(diagId);
          const author = (authorInputEl && authorInputEl.value.trim()) || 'Reviewer';
          try { localStorage.setItem('wode_reviewer_name', author); } catch (err) {}

          const now = new Date();
          const ts = now.toLocaleDateString('vi-VN') + ' ' + now.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
          comments.push({
            id: 'cmt_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
            diagramId: diag.id,
            diagramOrder: diag.order,
            diagramTitle: diag.title,
            author: author,
            text: txt,
            createdAt: ts,
            resolved: false,
            replies: [],
          });
          if (textInputEl) textInputEl.value = '';
          activeFilterDiagId = diag.id;
          markDirty(true);
          renderAll();
        });
      }

      if (textInputEl) {
        textInputEl.addEventListener('keydown', function(e) {
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
            e.preventDefault();
            if (formEl) formEl.dispatchEvent(new Event('submit', { cancelable: true }));
          }
        });
      }

      if (railToggleBtn) {
        railToggleBtn.addEventListener('click', function() {
          setDrawerOpen(!isOpen);
          renderRail();
        });
      }
      if (hdrCommentsBtn) {
        hdrCommentsBtn.addEventListener('click', function() {
          setDrawerOpen(!isOpen);
          renderRail();
        });
      }
      if (drawerMinBtn) {
        drawerMinBtn.addEventListener('click', function() {
          setDrawerOpen(false);
          renderRail();
        });
      }

      async function saveReviewedHtml() {
        const payload = {
          version: 1,
          updatedAt: new Date().toISOString(),
          comments: comments,
        };
        const safeJson = JSON.stringify(payload, null, 2).replace(new RegExp('<' + '/script', 'gi'), '<\\\\/script');
        if (commentsScript) {
          commentsScript.textContent = '\\n' + safeJson + '\\n';
        }

        const docClone = document.documentElement.cloneNode(true);
        const cloneCommentsScript = docClone.querySelector('#wode-review-comments');
        if (cloneCommentsScript) {
          cloneCommentsScript.textContent = '\\n' + safeJson + '\\n';
        }
        const cloneDrawer = docClone.querySelector('#comments-drawer');
        if (cloneDrawer) cloneDrawer.classList.remove('open');
        const cloneWrapper = docClone.querySelector('#diagram-wrapper');
        if (cloneWrapper) cloneWrapper.removeAttribute('style');
        const cloneList = docClone.querySelector('#comments-list');
        if (cloneList) cloneList.innerHTML = '';
        const cloneFilter = docClone.querySelector('#comment-filter-tabs');
        if (cloneFilter) cloneFilter.innerHTML = '';
        const cloneRail = docClone.querySelector('#comments-rail-items');
        if (cloneRail) cloneRail.innerHTML = '';
        const cloneText = docClone.querySelector('#comment-text-input');
        if (cloneText) cloneText.textContent = '';
        const cloneDot = docClone.querySelector('#unsaved-dot');
        if (cloneDot) cloneDot.classList.remove('visible');
        const cloneToast = docClone.querySelector('#save-toast');
        if (cloneToast) {
          cloneToast.textContent = '';
          cloneToast.classList.remove('show');
        }

        const htmlOut = '<!DOCTYPE html>\\n' + docClone.outerHTML;
        const baseTitle = document.title.replace(/\\s*—\\s*Wode Diagram.*$/i, '').replace(/[\\\\/?%*:|"<>]/g, '_') || 'workflow';
        const suggestedName = baseTitle + '_reviewed.html';

        try {
          if (typeof window.showSaveFilePicker === 'function') {
            const handle = await window.showSaveFilePicker({
              suggestedName: suggestedName,
              types: [{ description: 'HTML File', accept: { 'text/html': ['.html'] } }],
            });
            const writable = await handle.createWritable();
            await writable.write(htmlOut);
            await writable.close();
            markDirty(false);
            showToast('✓ Đã lưu file HTML kèm ' + comments.length + ' comment!');
            return;
          }
        } catch (err) {
          if (err && err.name === 'AbortError') return;
        }

        const blob = new Blob([htmlOut], { type: 'text/html;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = suggestedName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(function() { URL.revokeObjectURL(url); }, 1000);
        markDirty(false);
        showToast('✓ Đã tải xuống ' + suggestedName + ' kèm ' + comments.length + ' comment!');
      }

      if (hdrSaveBtn) {
        hdrSaveBtn.addEventListener('click', saveReviewedHtml);
      }

      renderAll();
    })();
  </script>

  <!-- Embedded Source Data for 2-way Re-import -->
  <script id="workflow-source-data" type="application/json">
${jsonSource}
  </script>
</body>
</html>`;
    return htmlContent;
  }

  /**
   * Export standalone HTML with embedded viewer & JSON source data
   */
  public static async exportHTML(schema: ProjectSchema, options: ExportOptions = {}): Promise<string> {
    const isDark = !!options.darkMode;
    const projectName = schema.metadata.project_name || 'Workflow Diagram';
    const htmlContent = this.buildHtml(schema, options);

    const fileName = `${projectName.replace(/[/\\?%*:|"<>]/g, '_') || 'workflow'}${isDark ? '_dark' : ''}.html`;
    FileSystemService.downloadFile(fileName, htmlContent, 'text/html');
    LoggerService.info('ExportService', `Đã xuất file HTML ${isDark ? 'Dark Mode + Glow' : 'Light Mode'}: ${fileName}`);
    return fileName;
  }

  private static getSymbolSvg(symbol?: string, size = 11): string {
    switch (symbol) {
      case 'user-action':
        return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>`;
      case 'bot':
        return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/></svg>`;
      case 'check':
        return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/></svg>`;
      case 'timer':
        return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>`;
      default:
        return '';
    }
  }

  private static getSpecialIconSvg(kind: 'storage' | 'mediator', size = 10): string {
    if (kind === 'storage') {
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/><path d="M3 12c0 1.66 4 3 9 3s9-1.34 9-3"/></svg>`;
    }
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m16 3 4 4-4 4"/><path d="M20 7H4"/><path d="m8 21-4-4 4-4"/><path d="M4 17h16"/></svg>`;
  }

  private static escapeXml(unsafe: string): string {
    return unsafe.replace(/[<>&'"]/g, (c) => {
      switch (c) {
        case '<':
          return '&lt;';
        case '>':
          return '&gt;';
        case '&':
          return '&amp;';
        case '\'':
          return '&apos;';
        case '"':
          return '&quot;';
        default:
          return c;
      }
    });
  }
}

/**
 * Neon no formato do ícone, padrão do app inteiro (ver "Regra do Neon no Formato do Ícone" em
 * .agents/AGENTS.md).
 *
 * Todo ícone SVG (FontAwesome/MUI) dentro de algo clicável ganha, por trás do desenho original,
 * três cópias do próprio contorno como traços largos e transparentes. No hover/foco/ativo elas
 * acendem e formam o brilho, sem `filter: drop-shadow` (que o Electron desenha como um quadrado
 * escuro dentro de painéis com backdrop-filter). O estilo fica em `neonIcons.css`.
 */
import './neonIcons.css'

const ICON_SELECTOR = 'svg.svg-inline--fa, svg.MuiSvgIcon-root'
const HOST_SELECTOR =
  'button, [role="button"], a, [role="tab"], [role="menuitem"], .clickable'
const LAYERS = ['halo', 'outer', 'inner'] as const
const LAYER_CLASS = 'neonGlowLayer'
const ENHANCED_CLASS = 'neonGlowIcon'

const isLayer = (node: Element) => node.classList.contains(LAYER_CLASS)

/**
 * Ícones já tratados. Não dá para confiar só na classe `neonGlowIcon`: quando o React troca o ícone
 * (ex.: play -> spinner ao carregar) ele reescreve o `class` do <svg> e apaga a nossa classe. Aí as
 * camadas do desenho antigo ficavam no SVG sem o CSS que as deixa transparentes, viravam um play
 * preto sólido e giravam junto com o spinner.
 */
const enhanced = new WeakSet<SVGSVGElement>()

function ensureClass(svg: SVGSVGElement) {
  // Só escreve se faltar: escrever o mesmo valor também gera mutação e entraria em laço.
  if (!svg.classList.contains(ENHANCED_CLASS)) svg.classList.add(ENHANCED_CLASS)
}

function syncLayers(svg: SVGSVGElement) {
  ensureClass(svg)
  svg.querySelectorAll(`.${LAYER_CLASS}`).forEach((layer) => layer.remove())
  const shapes = Array.from(
    svg.querySelectorAll<SVGGeometryElement>('path, circle, rect, polygon')
  ).filter((shape) => !isLayer(shape))
  for (const shape of shapes) {
    for (const layer of LAYERS) {
      const copy = shape.cloneNode(false) as SVGGeometryElement
      copy.removeAttribute('style')
      copy.removeAttribute('class')
      copy.removeAttribute('opacity')
      copy.setAttribute('class', `${LAYER_CLASS} ${LAYER_CLASS}--${layer}`)
      copy.setAttribute('aria-hidden', 'true')
      // Reserva: mesmo sem o CSS a cópia nunca aparece como um desenho sólido.
      copy.setAttribute('fill', 'none')
      copy.setAttribute('stroke-opacity', '0')
      shape.parentNode?.insertBefore(copy, shape)
    }
  }
}

function enhance(svg: SVGSVGElement) {
  if (enhanced.has(svg)) return
  if (svg.classList.contains('neonIcon')) return // NeonIcon já desenha as camadas
  if (!svg.closest(HOST_SELECTOR)) return
  enhanced.add(svg)
  syncLayers(svg)
}

function scan(root: ParentNode) {
  if (root instanceof SVGSVGElement && root.matches(ICON_SELECTOR))
    enhance(root)
  root.querySelectorAll?.<SVGSVGElement>(ICON_SELECTOR).forEach(enhance)
}

/** O <svg> tratado que contém o nó (ou é ele). */
function enhancedSvgOf(node: Node): SVGSVGElement | null {
  if (!(node instanceof Element)) return null
  const svg = node instanceof SVGSVGElement ? node : node.closest('svg')
  return svg && enhanced.has(svg) ? svg : null
}

let started = false

/** Liga o neon em camadas para os ícones já na tela e para os que aparecerem depois. */
export function startNeonIcons() {
  if (started || typeof document === 'undefined') return
  started = true
  scan(document.body)

  const pending = new Set<SVGSVGElement>()
  let frame = 0
  const flush = () => {
    frame = 0
    pending.forEach((svg) => {
      if (svg.isConnected) syncLayers(svg)
    })
    pending.clear()
  }
  const resync = (svg: SVGSVGElement | null) => {
    if (!svg) return
    // A classe volta na hora, para não haver nem um quadro com as camadas antigas sem CSS.
    ensureClass(svg)
    pending.add(svg)
    if (!frame) frame = requestAnimationFrame(flush)
  }

  new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      if (mutation.type === 'childList') {
        mutation.addedNodes.forEach((node) => {
          if (node instanceof Element && !isLayer(node)) scan(node)
        })
        // O React trocou o <path> do ícone por outro: refaz as camadas daquele ícone.
        const changed = [
          ...Array.from(mutation.addedNodes),
          ...Array.from(mutation.removedNodes)
        ].some((node) => !(node instanceof Element) || !isLayer(node))
        if (changed) resync(enhancedSvgOf(mutation.target))
        continue
      }
      const target = mutation.target as Element
      if (isLayer(target)) continue
      const svg = enhancedSvgOf(target)
      if (!svg) continue
      // Mudança só de classe no próprio <svg> com a nossa classe ainda lá (ex.: a que acabamos
      // de pôr de volta) não muda o desenho.
      if (
        mutation.attributeName === 'class' &&
        target === svg &&
        svg.classList.contains(ENHANCED_CLASS)
      )
        continue
      // O React trocou o desenho ou o `class` do ícone (ex.: play -> spinner): refaz as camadas.
      resync(svg)
    }
  }).observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['d', 'points', 'transform', 'class']
  })
}

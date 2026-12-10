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

function syncLayers(svg: SVGSVGElement) {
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
      shape.parentNode?.insertBefore(copy, shape)
    }
  }
}

function enhance(svg: SVGSVGElement) {
  if (svg.classList.contains(ENHANCED_CLASS)) return
  if (svg.classList.contains('neonIcon')) return // NeonIcon já desenha as camadas
  if (!svg.closest(HOST_SELECTOR)) return
  svg.classList.add(ENHANCED_CLASS)
  syncLayers(svg)
}

function scan(root: ParentNode) {
  if (root instanceof SVGSVGElement && root.matches(ICON_SELECTOR))
    enhance(root)
  root.querySelectorAll?.<SVGSVGElement>(ICON_SELECTOR).forEach(enhance)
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

  new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      if (mutation.type === 'childList') {
        mutation.addedNodes.forEach((node) => {
          if (node instanceof Element && !isLayer(node)) scan(node)
        })
        continue
      }
      // O React trocou o desenho do ícone (ex.: spinner -> seta): refaz as camadas daquele ícone.
      const target = mutation.target as Element
      if (isLayer(target)) continue
      const svg = target.closest?.(`svg.${ENHANCED_CLASS}`) as SVGSVGElement
      if (!svg) continue
      pending.add(svg)
      if (!frame) frame = requestAnimationFrame(flush)
    }
  }).observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['d', 'points', 'transform']
  })
}

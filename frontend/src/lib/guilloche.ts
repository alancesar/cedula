/**
 * The banknote's line drawings, from the formulas in ROADMAP.md ("Desenhos
 * gerados por código"). Sampling and rounding are the ones used in Paper, so
 * the paths are the same, character by character. Each is computed on first use
 * and kept: they are long, and they never change.
 */

type Point = [x: number, y: number]

const turn = 2 * Math.PI

function polyline(points: Point[]): string {
  return `M${points.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}`
}

function once(draw: () => string): () => string {
  let path: string | undefined
  return () => (path ??= draw())
}

/** 380 × 380. */
export const rosettePath = once(() => {
  const layers = [
    { radius: 158, amplitude: 28, waves: 12, curves: 10, phase: 0 },
    { radius: 118, amplitude: 20, waves: 18, curves: 8, phase: 0.3 },
    { radius: 84, amplitude: 18, waves: 9, curves: 8, phase: 0 },
  ]
  const steps = 900
  let path = ''
  for (const { radius, amplitude, waves, curves, phase } of layers) {
    for (let curve = 0; curve < curves; curve++) {
      const points: Point[] = []
      for (let step = 0; step < steps; step++) {
        const angle = (turn * step) / steps
        const r = radius + amplitude * Math.sin(waves * angle + (turn * curve) / curves + phase)
        points.push([190 + r * Math.cos(angle), 190 + r * Math.sin(angle)])
      }
      path += `${polyline(points)}Z`
    }
  }
  return path
})

/** 1312 × 22. */
export const bandPath = once(() => {
  const curves = 8
  let path = ''
  for (let curve = 0; curve < curves; curve++) {
    const points: Point[] = []
    for (let x = 0; x <= 1312; x += 2) {
      const wave = Math.sin((turn * x) / 41 + (turn * curve) / curves)
      points.push([x, 11 + 10 * wave * (0.62 + 0.38 * Math.cos((turn * x) / 164))])
    }
    path += polyline(points)
  }
  return path
})

/** 1312 × 396. */
export const backgroundPath = once(() => {
  const bump = (x: number, y: number, width: number, height: number) =>
    Math.exp(-((x / width) ** 2 + (y / height) ** 2))
  let path = ''
  for (let y0 = -20; y0 <= 425; y0 += 7) {
    const points: Point[] = []
    for (let x = 0; x <= 1312; x += 6) {
      const lift = 26 * bump(x - 330, y0 - 200, 330, 95) + 20 * bump(x - 860, y0 - 250, 200, 90)
      points.push([x, y0 - lift + 5 * Math.sin(x / 88 + y0 / 46)])
    }
    path += polyline(points)
  }
  return path
})

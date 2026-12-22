import * as THREE from "three";
import type { Episode, SceneEntity } from "./types";
import { entityColor } from "./velocity";

/** A transition owns both vertices of its segment. Never interpolate across a gap. */
export function sceneTrack(
  scene: THREE.Scene,
  episode: Episode,
  spec: SceneEntity,
) {
  const count = episode.frames.length - 1;
  const positions = new Float32Array(count * 6);
  const bounds = new THREE.Box3();
  for (let i = 0; i <= count; i++) {
    const p = episode.frames[i].entities[spec.id].position;
    bounds.expandByPoint(new THREE.Vector3(...p));
    if (i > 0) positions.set(p, i * 6 - 3);
    if (i < count) positions.set(p, i * 6);
  }
  const vertices = new THREE.BufferAttribute(positions, 3);
  const colors = new THREE.BufferAttribute(new Float32Array(count * 6), 3);
  const geometry = () =>
    new THREE.BufferGeometry()
      .setAttribute("position", vertices)
      .setAttribute("color", colors);
  const ghost = new THREE.LineSegments(
    geometry(),
    new THREE.LineBasicMaterial({ vertexColors: true, transparent: true }),
  );
  const line = new THREE.LineSegments(
    geometry(),
    new THREE.LineBasicMaterial({ vertexColors: true }),
  );
  // The middle of the diverging scale is nearly the background color. A fine
  // outline keeps zero-reward and still-unplayed samples visible on the grid.
  const edge = new THREE.Points(
    ghost.geometry,
    new THREE.PointsMaterial({
      color: "#627580",
      size: 5,
      sizeAttenuation: false,
      depthWrite: false,
    }),
  );
  const samples = new THREE.Points(
    ghost.geometry,
    new THREE.PointsMaterial({
      vertexColors: true,
      size: 3,
      sizeAttenuation: false,
    }),
  );
  edge.renderOrder = 1;
  samples.renderOrder = 2;
  scene.add(ghost, line, edge, samples);
  let colored = false;

  function recolor(
    values: (number | null)[] | null,
    low: number,
    high: number,
    logColor = false,
    boundsInSteps?: [number, number],
  ) {
    const color = new THREE.Color(entityColor(spec));
    // Interpolate in sRGB to match the gradient used by the legend.
    const negative = new THREE.Color("#a52b39").convertLinearToSRGB(),
      positive = new THREE.Color("#007d83").convertLinearToSRGB(),
      zero = new THREE.Color("#e6ecef").convertLinearToSRGB();
    const logMax = Math.log1p(1000);
    colored = values !== null;
    ghost.material.opacity = colored ? 0.8 : 0.48;
    for (let i = 0; i < count; i++) {
      if (values) {
        const v = values[i + 1];
        const outside =
          boundsInSteps && (i < boundsInSteps[0] || i > boundsInSteps[1]);
        color.set(outside ? "#b1c6dc" : "#89949b");
        if (!outside && v != null && Number.isFinite(v)) {
          const limit = Math.abs(v < 0 ? low : high) || 1;
          const ratio = Math.min(1, Math.abs(v) / limit);
          const intensity = logColor
            ? Math.log1p(1000 * ratio) / logMax
            : ratio;
          color
            .copy(zero)
            .lerp(v < 0 ? negative : positive, intensity)
            .convertSRGBToLinear();
        }
      }
      colors.setXYZ(i * 2, color.r, color.g, color.b);
      colors.setXYZ(i * 2 + 1, color.r, color.g, color.b);
    }
    colors.needsUpdate = true;
  }

  function show(steps: number, visible: boolean) {
    line.geometry.setDrawRange(0, 2 * steps);
    ghost.visible = line.visible = visible;
    edge.visible = samples.visible = visible && colored;
  }
  return { ghost, line, recolor, show, bounds };
}

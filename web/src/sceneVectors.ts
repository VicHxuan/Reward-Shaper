import * as THREE from "three";
import { entityColor, terminalVelocity, type velocityAt } from "./velocity";
import type { Episode, SceneEntity } from "./types";

// Use a solid shaft so direction stays legible on GPUs with 1-pixel line widths.
function arrow() {
  const group = new THREE.Group();
  const material = new THREE.MeshBasicMaterial({ depthTest: false });
  const shaft = new THREE.Mesh(
    new THREE.CylinderGeometry(0.015, 0.015, 0.8, 8),
    material,
  );
  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.065, 0.2, 12), material);
  shaft.position.y = 0.4;
  cone.position.y = 0.9;
  shaft.renderOrder = cone.renderOrder = 10;
  group.add(shaft, cone);
  const up = new THREE.Vector3(0, 1, 0);
  const axis = new THREE.Vector3();
  function update(
    origin: THREE.Vector3,
    direction: number[],
    length: number,
    color: string,
  ) {
    group.position.copy(origin);
    group.quaternion.setFromUnitVectors(up, axis.fromArray(direction));
    group.scale.setScalar(length);
    material.color.set(color);
  }
  return { group, update };
}

function labelAt(text: string, end: THREE.Vector3, color: string) {
  const labelCanvas = document.createElement("canvas");
  labelCanvas.width = 384;
  labelCanvas.height = 96;
  const ctx = labelCanvas.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, 384, 96);
  ctx.fillStyle = color;
  ctx.font = "600 40px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 192, 48, 368);
  const labelTexture = new THREE.CanvasTexture(labelCanvas);
  labelTexture.colorSpace = THREE.SRGBColorSpace;
  const label = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: labelTexture,
      toneMapped: false,
      depthTest: false,
      sizeAttenuation: false,
    }),
  );
  label.position.copy(end);
  label.scale.set(0.28, 0.07, 1);
  label.renderOrder = 11;

  return label;
}

export function sceneVectors(
  scene: THREE.Scene,
  episode: Episode,
  bounds: THREE.Box3,
) {
  const live = arrow();
  const bodyAxes = new THREE.AxesHelper(1);
  bodyAxes.setColors("#bd373e", "#00854a", "#3156b6");
  (bodyAxes.material as THREE.Material).depthTest = false;
  bodyAxes.renderOrder = 8;
  const terminal = new THREE.Group();
  scene.add(live.group, bodyAxes, terminal);
  const last = episode.frames.at(-1)!;
  const subjects = episode.header.scene.entities.filter(
    (spec) => spec.role !== "obstacle",
  );
  const finalBounds = new THREE.Box3();
  for (const spec of subjects)
    finalBounds.expandByPoint(
      new THREE.Vector3(...last.entities[spec.id].position),
    );
  if (finalBounds.isEmpty()) finalBounds.copy(bounds);
  const finalExtent = Math.max(
    6,
    finalBounds.getSize(new THREE.Vector3()).length(),
  );
  const finalVelocities = subjects.map((spec) => ({
    spec,
    ...terminalVelocity(episode, spec),
  }));
  const maxSpeed = Math.max(1e-6, ...finalVelocities.map((v) => v.speed ?? 0));
  const largestModel = Math.max(
    0,
    ...subjects.map((spec) => Math.max(...spec.size)),
  );
  const arrowScale = (Math.max(finalExtent, largestModel * 2) * 2.5) / maxSpeed;
  const labels: { origin: THREE.Vector3; label: THREE.Sprite }[] = [];
  for (const v of finalVelocities) {
    if (!v.direction || !v.speed) continue;
    const length = v.speed * arrowScale;
    const origin = new THREE.Vector3(...last.entities[v.spec.id].position);
    const direction = new THREE.Vector3(...v.direction);
    const end = origin.clone().addScaledVector(direction, length);
    finalBounds.expandByPoint(end);

    const visual = arrow();
    const color = entityColor(v.spec);
    visual.update(origin, v.direction, length, color);
    visual.group.scale.multiply(new THREE.Vector3(0.55, 1, 0.55));
    const name = v.spec.label ?? v.spec.id;
    const label = labelAt(name + " " + v.speed.toFixed(2) + " m/s", end, color);
    terminal.add(visual.group, label);
    labels.push({ origin, label });
  }
  const projected = new THREE.Vector3();
  const finalCenter = finalBounds.getCenter(new THREE.Vector3());
  const vectorExtent = finalBounds.getSize(new THREE.Vector3()).length() * 1.15;

  function update(
    state: {
      primary: SceneEntity;
      frame: { t_ns: number };
      velocity: ReturnType<typeof velocityAt>;
      liveVelocity: boolean;
      velocities: boolean;
    },
    object: THREE.Group,
    camera: THREE.Camera,
  ) {
    const { primary: spec, velocity, liveVelocity, velocities } = state;
    const atEnd = state.frame.t_ns === last.t_ns;
    const distance = camera.position.distanceTo(object.position);
    bodyAxes.visible = spec.orientation_available !== false;
    if (bodyAxes.visible) {
      bodyAxes.position.copy(object.position);
      bodyAxes.quaternion.copy(object.quaternion);
      bodyAxes.scale.setScalar(distance * 0.064);
    }
    // A constant screen length shows live direction. At the end, magnitudes share a scale.
    terminal.visible = atEnd && velocities;
    if (terminal.visible) {
      // Keep each label beyond its arrow tip as the orbit camera rotates.
      camera.updateMatrixWorld();
      for (const { origin, label } of labels) {
        const y = projected.copy(origin).project(camera).y;
        label.center.y =
          projected.copy(label.position).project(camera).y < y ? 1.6 : -0.6;
      }
    }
    live.group.visible = !atEnd && liveVelocity && !!velocity.direction;
    if (live.group.visible && velocity.direction)
      live.update(
        object.position,
        velocity.direction,
        distance * 0.13,
        entityColor(spec),
      );
    return terminal.visible ? labels.length : 0;
  }
  return { finalCenter, vectorExtent, largestModel, update };
}

import { test, expect } from "@playwright/test";
import * as THREE from "three";
import { disposeScene, pointCloud, sceneAssets } from "../src/sceneAssets";
import { sceneTrack } from "../src/sceneTrack";
import type { Episode, SceneEntity } from "../src/types";
import { velocityAt } from "../src/velocity";

const entity: SceneEntity = { id: "tool", shape: "box", size: [1, 2, 3] };
const episode = {
  frames: [0, 1, 3].map((x) => ({
    t_ns: x * 500_000_000,
    signals: {},
    entities: { tool: { position: [x, 2, 1] } },
  })),
} as unknown as Episode;

test("trajectory colors use the transition's endpoint and can be changed in place", () => {
  const world = new THREE.Scene();
  const track = sceneTrack(world, episode, entity);
  const colors = track.line.geometry.getAttribute("color");
  const hex = (i: number) =>
    new THREE.Color().fromBufferAttribute(colors, i).getHexString();
  track.show(1, true);
  expect(track.line.geometry.drawRange.count).toBe(2);
  expect(track.ghost.geometry.getAttribute("color")).toBe(colors);
  track.recolor([null, -2, 2], -2, 2);
  expect([0, 1, 2, 3].map(hex)).toEqual([
    "a52b39",
    "a52b39",
    "007d83",
    "007d83",
  ]);
  track.recolor([null, null, 0], 0, 0);
  expect([0, 1, 2, 3].map(hex)).toEqual([
    "89949b",
    "89949b",
    "e6ecef",
    "e6ecef",
  ]);
  track.recolor([null, null, null], -1, 1, false, [1, 1]);
  expect([0, 2].map(hex)).toEqual(["b1c6dc", "89949b"]);
  expect(velocityAt(episode, entity, 0).source).toBe("unavailable");
  expect(velocityAt(episode, entity, 1).vector).toEqual([2, 0, 0]);
  expect(velocityAt(episode, entity, 2).vector).toEqual([2, 0, 0]);
  disposeScene(world);
});

test("symmetric logarithmic colors preserve zero, missing values and both endpoints", () => {
  const world = new THREE.Scene();
  const track = sceneTrack(world, episode, entity);
  const colors = track.line.geometry.getAttribute("color");
  const shades = (n: number | null, p: number, log = false) => {
    track.recolor([null, n, p], -2, 2, log);
    return [0, 2].map((i) =>
      new THREE.Color().fromBufferAttribute(colors, i).getHexString(),
    );
  };
  expect(shades(null, 0, true)).toEqual(shades(null, 0));
  expect(shades(-2, 2, true)).toEqual(shades(-2, 2));
  const half = (2 * (Math.sqrt(1001) - 1)) / 1000;
  expect(shades(-half, half, true)).toEqual(shades(-1, 1));
  expect(shades(-half, half, true)).not.toEqual(shades(-half, half));
  disposeScene(world);
});

test("unknown attitude suppresses directional geometry; obstacles stand along Z", () => {
  const assets = sceneAssets("test", () => {});
  const point = assets.object({ ...entity, orientation_available: false });
  expect((point.children[0] as THREE.Mesh).geometry.type).toBe(
    "SphereGeometry",
  );
  const capsule = assets.object({
    ...entity,
    shape: "capsule",
    size: [1, 1, 3],
  });
  const bounds = new THREE.Box3().setFromObject(capsule);
  expect(bounds.getSize(new THREE.Vector3()).toArray()).toEqual([1, 1, 3]);
  assets.abort();
  disposeScene(capsule);
  disposeScene(point);
});

const scans = {
  xyz: "# xyzrgb\n1 2 3 255 0 0\nNaN 0 0 0 255 0\n4 5 6 0 0 255\n",
  ply: "ply\nformat ascii 1.0\nelement vertex 2\nproperty float x\nproperty float y\nproperty float z\nend_header\n1 2 3\n4 5 6\n",
  pcd: "VERSION 0.7\nFIELDS x y z\nSIZE 4 4 4\nTYPE F F F\nCOUNT 1 1 1\nWIDTH 2\nHEIGHT 1\nPOINTS 2\nDATA ascii\n1 2 3\n4 5 6\n",
};

for (const [suffix, raw] of Object.entries(scans)) {
  test(
    suffix +
      " registered points preserve world coordinates and original colors",
    () => {
      const cloud = pointCloud(
        {
          id: "map",
          file: "assets/map." + suffix,
          position: [1, 3, 5],
          scale: 2,
          orientation: [0, 0, 0, 1],
          point_size: 0.1,
        },
        new TextEncoder().encode(raw).buffer,
      );
      expect([...cloud.geometry.getAttribute("position").array]).toEqual([
        1, 2, 3, 4, 5, 6,
      ]);
      expect(cloud.localToWorld(new THREE.Vector3(1, 2, 3)).toArray()).toEqual([
        -1, -1, 11,
      ]);
      if (suffix === "xyz") {
        expect(cloud.material.vertexColors).toBe(true);
        expect([...cloud.geometry.getAttribute("color").array]).toEqual([
          1, 0, 0, 0, 0, 1,
        ]);
      }
      disposeScene(cloud);
    },
  );
}

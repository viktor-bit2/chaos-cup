// Pooled skid-mark decals: one InstancedMesh ring buffer of flat quads.
import * as THREE from 'three';

const LIFE = 14;
export class SkidMarks {
  constructor(scene, max = 900) {
    this.max = max; this.head = 0; this.count = 0;
    this.data = new Float32Array(max * 5); // x,z,yaw,width,birth
    const g = new THREE.PlaneGeometry(0.3, 1.0); g.rotateX(-Math.PI / 2);
    const m = new THREE.MeshBasicMaterial({ color: 0x1a1a22, transparent: true, opacity: 0.38, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    this.mesh = new THREE.InstancedMesh(g, m, max);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 1;
    this.mesh.count = 0;
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._p = new THREE.Vector3(); this._s = new THREE.Vector3();
    this._up = new THREE.Vector3(0, 1, 0);
    scene.add(this.mesh); this.scene = scene;
  }
  add(x, z, yaw, k, t) {
    const i = this.head; this.head = (this.head + 1) % this.max; this.count = Math.min(this.max, this.count + 1);
    this.data.set([x, z, yaw, 0.5 + 0.5 * k, t], i * 5);
    this._set(i, 1);
    this.mesh.count = this.count;
  }
  _set(i, f) {
    const d = this.data;
    this._q.setFromAxisAngle(this._up, d[i * 5 + 2]);
    this._p.set(d[i * 5], 0.03, d[i * 5 + 1]);
    const s = d[i * 5 + 3] * f;
    this._s.set(s, 1, 1);
    this._m.compose(this._p, this._q, this._s);
    this.mesh.setMatrixAt(i, this._m);
  }
  update(t) {
    this._acc = (this._acc || 0) + 1;
    if (this._acc % 6 !== 0 && this.count) { this.mesh.instanceMatrix.needsUpdate = true; return; }
    for (let i = 0; i < this.count; i++) {
      const age = t - this.data[i * 5 + 4];
      if (age > LIFE || age < 0) this._set(i, 0);
      else this._set(i, age > LIFE - 4 ? (LIFE - age) / 4 : 1);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
  dispose() { this.scene.remove(this.mesh); this.mesh.geometry.dispose(); this.mesh.material.dispose(); }
}

// Dev scene: character lineup for visual checks (?dev=chars)
import * as THREE from 'three';
import { setupStage } from '../engine/environment.js';
import { Character } from '../game/character.js';
import { toyMaterial, noiseNormalMap } from '../engine/materials.js';

export async function run(engine) {
  const scene = new THREE.Scene();
  const preset = new URLSearchParams(location.search).get('sky') || 'golden';
  const { rig } = setupStage(engine, scene, preset, { radius: 8 });
  const ground = new THREE.Mesh(new THREE.CylinderGeometry(7, 7.4, 1, 64), toyMaterial(0x7fd36b, { roughness: 0.85, normalMap: noiseNormalMap({ scale: 10, strength: 1.2 }) }));
  ground.position.y = -0.5; ground.receiveShadow = true;
  scene.add(ground);
  engine.setScene(scene);
  const hats = ['crown', 'party', 'viking', 'propeller', 'wizard', 'cap', 'headphones', 'bunny'];
  const colors = ['red', 'blue', 'green', 'yellow', 'purple', 'orange', 'pink', 'cyan'];
  const anims = ['idle', 'run', 'win', 'idle', 'jump', 'lose', 'cheer', 'stun'];
  const chars = [];
  const n = +(new URLSearchParams(location.search).get('n') || 4);
  for (let i = 0; i < n; i++) {
    const c = new Character({ color: colors[i], hat: hats[i], face: ['happy', 'cool', 'cheeky', 'sleepy'][i % 4] });
    c.addTo(scene);
    const x = (i - (n - 1) / 2) * 1.6;
    c.state = { x, y: 0, z: 0, yaw: 0, vx: 0, vy: 0, vz: 0, grounded: true, groundY: 0, anim: anims[i] };
    chars.push(c);
  }
  engine.rig.set(new THREE.Vector3(0, 2.4, 7.5), new THREE.Vector3(0, 0.9, 0), 38);
  engine.onFrame = (dt) => {
    for (const c of chars) {
      if (c.state.anim === 'run') { c.state.vx = 0; c.state.vz = 4; }
      c.update(dt, c.state);
    }
  };
  setTimeout(() => engine.fx.confetti(0, 3, 0, 120), 300);
  await engine.renderer.precompile(scene, engine.camera);
}

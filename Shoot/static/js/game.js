import * as THREE from 'three';
const CANNON_ES_URL = 'https://cdn.jsdelivr.net/npm/cannon-es@0.20.0/dist/cannon-es.js';

// ========== Multiplayer Battle Royale Game ==========
class MultiplayerBattleRoyale {
    constructor() {
        this.socket = null;
        this.CANNON = null;
        this.localPlayerId = null;
        this.localPlayer = null;
        this.username = '';
        
        this.config = {
            volume: 0.5,
            quality: 'high',
            sensitivity: 1.0,
            mapSize: 200
        };

        this.state = {
            PARACHUTE: 'parachute',
            GROUND: 'ground',
            SPECTATE: 'spectate',
            DEAD: 'dead'
        };

        this.gameState = this.state.PARACHUTE;
        this.isGameOver = false;
        this.jumpPressed = false;
        this.parachuteOpen = false;
        this.fallSpeed = 0;
        this.isLocked = false;
        this.mouseDown = false;

        this.lastShotTime = 0;
        this.lastUpdateTime = 0;
        this.updateInterval = 50;

        this.safeZoneRadius = 100;
        this.safeZoneCenter = new THREE.Vector3(0, 0, 0);
        this.poisonTimer = 0;

        this.keys = { w: false, a: false, s: false, d: false, space: false, shift: false };
        this.euler = new THREE.Euler(0, 0, 0, 'YXZ');

        this.remotePlayers = {};
        this.doors = {};
        this.pickups = [];
        this.pickupMeshes = {};
        this.housePositions = [];
        this.terrainZones = [];

        // Bullet trail system
        this.bulletTrails = [];
        
        // Reload system
        this.isReloading = false;
        this.reloadTime = 2000;
        this.reloadStartTime = 0;

        // Inventory system
        this.inventory = {
            medkits: 0,
            weaponName: null
        };

        this.clock = new THREE.Clock();
    }

    // ========== Initialization ==========
    async init() {
        await this.loadPhysicsEngine();
        this.initSocket();
        this.setupLoginUI();
        this.showLoginScreen();
    }

    async loadPhysicsEngine() {
        try {
            const module = await import(CANNON_ES_URL);
            this.CANNON = module.default || module;
            document.getElementById('loadingProgress').textContent = '物理引擎加载完成';
        } catch (error) {
            console.error('Failed to load CANNON-ES:', error);
            document.getElementById('loadingProgress').textContent = '加载失败，请刷新页面';
        }
    }

    initSocket() {
        this.socket = io();

        this.socket.on('connect', () => {
            console.log('Connected to server');
            this.updateConnectionStatus(true);
        });

        this.socket.on('disconnect', () => {
            console.log('Disconnected from server');
            this.updateConnectionStatus(false);
        });

        this.socket.on('game_init', (data) => this.handleGameInit(data));
        this.socket.on('player_joined', (data) => this.handlePlayerJoined(data));
        this.socket.on('player_left', (data) => this.handlePlayerLeft(data));
        this.socket.on('player_moved', (data) => this.handlePlayerMoved(data));
        this.socket.on('player_shot', (data) => this.handlePlayerShot(data));
        this.socket.on('player_damaged', (data) => this.handlePlayerDamaged(data));
        this.socket.on('player_killed', (data) => this.handlePlayerKilled(data));
        this.socket.on('player_count', (data) => this.handlePlayerCount(data));
        this.socket.on('pickup_collected', (data) => this.handlePickupCollected(data));
        this.socket.on('door_toggled', (data) => this.handleDoorToggled(data));
        this.socket.on('safe_zone_update', (data) => this.handleSafeZoneUpdate(data));
        this.socket.on('ammo_updated', (data) => this.handleAmmoUpdated(data));
        this.socket.on('game_over', (data) => this.handleGameOver(data));
    }

    updateConnectionStatus(connected) {
        const el = document.getElementById('connectionStatus');
        if (el) {
            el.textContent = connected ? '🟢 已连接' : '🔴 已断开';
            el.className = 'connection-status ' + (connected ? 'connected' : 'disconnected');
        }
    }

    setupLoginUI() {
        const joinBtn = document.getElementById('joinBtn');
        const usernameInput = document.getElementById('usernameInput');

        joinBtn.addEventListener('click', () => this.joinGame());
        usernameInput.addEventListener('keypress', (e) => {
            if (e.key === 'Enter') this.joinGame();
        });
    }

    showLoginScreen() {
        document.getElementById('loading').classList.add('hidden');
        document.getElementById('loginScreen').classList.remove('hidden');
    }

    joinGame() {
        const input = document.getElementById('usernameInput');
        this.username = input.value.trim() || `玩家${Math.floor(Math.random() * 1000)}`;
        
        document.getElementById('loginScreen').classList.add('hidden');
        document.getElementById('ui').classList.remove('hidden');

        this.socket.emit('join_game', { username: this.username });
    }

    // ========== Socket Event Handlers ==========
    handleGameInit(data) {
        console.log('Game initialized:', data);
        
        this.localPlayerId = data.player.id;
        this.localPlayer = data.player;

        this.pickups = data.pickups;
        this.doors = data.doors;
        this.safeZoneRadius = data.safeZone.radius;
        this.safeZoneCenter.set(data.safeZone.center.x, 0, data.safeZone.center.z);

        this.initAudio();
        this.initScene();
        this.initPhysics();
        this.initTerrain();
        this.initGameObjects();
        this.initLocalPlayer();
        this.initParachute();
        this.initSafeZone();
        this.initControls();
        this.initMinimap();

        for (const [id, playerData] of Object.entries(data.players)) {
            if (id !== this.localPlayerId) {
                this.addRemotePlayer(playerData);
            }
        }

        this.updateAllUI();
        this.animate();
    }

    handlePlayerJoined(data) {
        console.log('Player joined:', data);
        if (data.id !== this.localPlayerId) {
            this.addRemotePlayer(data);
        }
    }

    handlePlayerLeft(data) {
        console.log('Player left:', data);
        this.removeRemotePlayer(data.id);
    }

    handlePlayerMoved(data) {
        if (data.id === this.localPlayerId) return;
        
        const remote = this.remotePlayers[data.id];
        if (remote) {
            remote.targetPosition.set(data.x, data.y, data.z);
            remote.targetRotationY = data.rotationY;
            remote.data.health = data.health;
            remote.data.isAlive = data.isAlive;
            remote.data.state = data.state;
        }
    }

    handlePlayerShot(data) {
        const origin = new THREE.Vector3(data.origin.x, data.origin.y, data.origin.z);
        const direction = new THREE.Vector3(data.direction.x, data.direction.y, data.direction.z);
        
        this.createBulletTrail(origin, direction, data.shooterId === this.localPlayerId);
        
        if (data.shooterId === this.localPlayerId) return;
        
        this.audioManager.play('gun');
        
        const remote = this.remotePlayers[data.shooterId];
        if (remote && remote.mesh) {
            this.createMuzzleFlash(remote.mesh.position.clone());
        }
    }

    handlePlayerDamaged(data) {
        if (data.targetId === this.localPlayerId) {
            this.localPlayer.health = data.health;
            this.localPlayer.armor = data.armor;
            this.updateAllUI();
            
            if (!data.isPoisonDamage) {
                this.audioManager.play('hit');
                this.showDamageEffect();
            }
        } else {
            const remote = this.remotePlayers[data.targetId];
            if (remote) {
                remote.data.health = data.health;
                this.flashPlayerRed(remote.mesh);
            }
        }
    }

    handlePlayerKilled(data) {
        this.addKillFeedEntry(data.killerName, data.victimName, data.victimId === this.localPlayerId);
        
        if (data.victimId === this.localPlayerId) {
            this.handleLocalPlayerDeath(data.killerName);
        } else {
            const remote = this.remotePlayers[data.victimId];
            if (remote) {
                remote.data.isAlive = false;
                remote.mesh.rotation.x = Math.PI / 2;
                remote.mesh.position.y = 0.3;
            }
        }

        this.audioManager.play('death');
    }

    handlePlayerCount(data) {
        document.getElementById('aliveCount').textContent = `👥 ${data.count}`;
        document.getElementById('playerCount').textContent = `在线玩家: ${data.count}`;
    }

    handlePickupCollected(data) {
        if (this.pickupMeshes[data.pickupId]) {
            this.scene.remove(this.pickupMeshes[data.pickupId]);
            delete this.pickupMeshes[data.pickupId];
        }

        if (data.playerId === this.localPlayerId) {
            const pickup = this.pickups.find(p => p.id === data.pickupId);
            
            this.localPlayer.health = data.playerHealth;
            this.localPlayer.armor = data.playerArmor;
            this.localPlayer.ammo = data.playerAmmo;
            this.localPlayer.reserveAmmo = data.playerReserveAmmo;
            this.localPlayer.hasWeapon = data.playerHasWeapon;
            
            if (pickup) {
                if (pickup.type === 'weapon') {
                    this.inventory.weaponName = '突击步枪';
                } else if (pickup.type === 'medkit') {
                    this.inventory.medkits++;
                }
                this.showPickupNotification(pickup.type);
            }
            
            this.updateAllUI();
        }

        const pickup = this.pickups.find(p => p.id === data.pickupId);
        if (pickup) pickup.collected = true;
    }

    handleDoorToggled(data) {
        const door = this.doors[data.doorId];
        if (door) {
            door.isOpen = data.isOpen;
            door.targetAngle = data.isOpen ? Math.PI / 2 : 0;
            this.audioManager.play('door');
        }
    }

    handleSafeZoneUpdate(data) {
        this.safeZoneRadius = data.radius;
        this.safeZoneCenter.set(data.center.x, 0, data.center.z);
        this.updateSafeZoneMesh();
        document.getElementById('safezone').textContent = `安全区: 半径 ${Math.floor(this.safeZoneRadius)}m`;
        this.audioManager.play('pickup');
    }

    handleAmmoUpdated(data) {
        this.localPlayer.ammo = data.ammo;
        this.localPlayer.reserveAmmo = data.reserveAmmo;
        this.updateAllUI();
    }

    handleGameOver(data) {
        this.isGameOver = true;
        document.exitPointerLock();

        if (data.winnerId === this.localPlayerId) {
            document.getElementById('victory').style.display = 'block';
        } else {
            document.getElementById('instructions').textContent = `游戏结束！${data.winnerName} 获胜！`;
        }
    }

    handleLocalPlayerDeath(killerName) {
        this.gameState = this.state.DEAD;
        this.localPlayer.isAlive = false;
        document.exitPointerLock();
        
        document.getElementById('killedBy').textContent = killerName ? `被 ${killerName} 击杀` : '被毒圈淘汰';
        document.getElementById('deathScreen').classList.remove('hidden');
        document.getElementById('instructions').textContent = '观战中... 按 Tab 查看计分板';
    }

    // ========== Remote Player Management ==========
    addRemotePlayer(data) {
        if (this.remotePlayers[data.id]) return;

        const mesh = this.createPlayerModel(data.color, false);
        mesh.position.set(data.x, data.y, data.z);
        this.scene.add(mesh);

        const nameTag = this.createNameTag(data.username);

        this.remotePlayers[data.id] = {
            mesh: mesh,
            nameTag: nameTag,
            targetPosition: new THREE.Vector3(data.x, data.y, data.z),
            targetRotationY: data.rotationY || 0,
            data: data
        };

        console.log(`Added remote player: ${data.username}`);
    }

    removeRemotePlayer(playerId) {
        const remote = this.remotePlayers[playerId];
        if (remote) {
            this.scene.remove(remote.mesh);
            if (remote.nameTag) {
                document.body.removeChild(remote.nameTag);
            }
            delete this.remotePlayers[playerId];
        }
    }

    createNameTag(username) {
        const div = document.createElement('div');
        div.className = 'player-nametag';
        div.textContent = username;
        div.style.display = 'none';
        document.body.appendChild(div);
        return div;
    }

    updateNameTags() {
        for (const [id, remote] of Object.entries(this.remotePlayers)) {
            if (!remote.data.isAlive || !remote.nameTag) continue;

            const pos = remote.mesh.position.clone();
            pos.y += 2.5;

            const vector = pos.project(this.camera);
            
            if (vector.z < 1) {
                const x = (vector.x * 0.5 + 0.5) * window.innerWidth;
                const y = (-vector.y * 0.5 + 0.5) * window.innerHeight;
                
                remote.nameTag.style.display = 'block';
                remote.nameTag.style.left = x + 'px';
                remote.nameTag.style.top = y + 'px';
            } else {
                remote.nameTag.style.display = 'none';
            }
        }
    }

    // ========== Audio System ==========
    initAudio() {
        this.audioManager = {
            ctx: null,
            init: function() {
                if (this.ctx) return;
                try {
                    this.ctx = new (window.AudioContext || window.webkitAudioContext)();
                } catch (e) {
                    console.warn("Audio not supported");
                }
            },
            play: (type) => {
                this.audioManager.init();
                if (!this.audioManager.ctx || this.config.volume === 0) return;

                const osc = this.audioManager.ctx.createOscillator();
                const gain = this.audioManager.ctx.createGain();
                osc.connect(gain);
                gain.connect(this.audioManager.ctx.destination);

                const now = this.audioManager.ctx.currentTime;
                let dur = 0.1;

                switch (type) {
                    case 'gun':
                        osc.type = 'sawtooth';
                        osc.frequency.setValueAtTime(150, now);
                        osc.frequency.exponentialRampToValueAtTime(40, now + 0.08);
                        gain.gain.setValueAtTime(0.25 * this.config.volume, now);
                        gain.gain.exponentialRampToValueAtTime(0.01, now + 0.1);
                        dur = 0.1;
                        break;
                    case 'pickup':
                        osc.type = 'sine';
                        osc.frequency.setValueAtTime(500, now);
                        osc.frequency.exponentialRampToValueAtTime(1000, now + 0.1);
                        gain.gain.setValueAtTime(0.1 * this.config.volume, now);
                        gain.gain.exponentialRampToValueAtTime(0.01, now + 0.15);
                        dur = 0.15;
                        break;
                    case 'door':
                        osc.type = 'triangle';
                        osc.frequency.setValueAtTime(80, now);
                        gain.gain.setValueAtTime(0.08 * this.config.volume, now);
                        gain.gain.exponentialRampToValueAtTime(0.01, now + 0.2);
                        dur = 0.2;
                        break;
                    case 'hit':
                        osc.type = 'square';
                        osc.frequency.setValueAtTime(180, now);
                        gain.gain.setValueAtTime(0.12 * this.config.volume, now);
                        gain.gain.exponentialRampToValueAtTime(0.01, now + 0.08);
                        dur = 0.08;
                        break;
                    case 'poison':
                        osc.type = 'square';
                        osc.frequency.setValueAtTime(60, now);
                        gain.gain.setValueAtTime(0.04 * this.config.volume, now);
                        gain.gain.exponentialRampToValueAtTime(0.01, now + 0.3);
                        dur = 0.3;
                        break;
                    case 'death':
                        osc.type = 'sawtooth';
                        osc.frequency.setValueAtTime(300, now);
                        osc.frequency.exponentialRampToValueAtTime(50, now + 0.5);
                        gain.gain.setValueAtTime(0.15 * this.config.volume, now);
                        gain.gain.exponentialRampToValueAtTime(0.01, now + 0.5);
                        dur = 0.5;
                        break;
                    case 'reload':
                        osc.type = 'triangle';
                        osc.frequency.setValueAtTime(200, now);
                        osc.frequency.setValueAtTime(300, now + 0.1);
                        gain.gain.setValueAtTime(0.1 * this.config.volume, now);
                        gain.gain.exponentialRampToValueAtTime(0.01, now + 0.2);
                        dur = 0.2;
                        break;
                    case 'empty':
                        osc.type = 'square';
                        osc.frequency.setValueAtTime(100, now);
                        gain.gain.setValueAtTime(0.08 * this.config.volume, now);
                        gain.gain.exponentialRampToValueAtTime(0.01, now + 0.05);
                        dur = 0.05;
                        break;
                }

                osc.start(now);
                osc.stop(now + dur);
            }
        };
    }

    // ========== Scene Setup ==========
    initScene() {
        this.scene = new THREE.Scene();
        this.scene.background = new THREE.Color(0x87ceeb);
        this.scene.fog = new THREE.Fog(0x87ceeb, 50, 250);

        this.camera = new THREE.PerspectiveCamera(
            75,
            window.innerWidth / window.innerHeight,
            0.1,
            1000
        );
        this.camera.position.set(this.localPlayer.x, this.localPlayer.y + 1.5, this.localPlayer.z);

        this.renderer = new THREE.WebGLRenderer({
            antialias: this.config.quality === 'high',
            powerPreference: 'high-performance'
        });
        this.renderer.setSize(window.innerWidth, window.innerHeight);
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        document.body.appendChild(this.renderer.domElement);

        this.ambient = new THREE.AmbientLight(0x606060, 0.7);
        this.scene.add(this.ambient);

        this.sun = new THREE.DirectionalLight(0xffffff, 1.2);
        this.sun.position.set(80, 120, 60);
        this.sun.castShadow = true;
        this.sun.shadow.mapSize.width = 2048;
        this.sun.shadow.mapSize.height = 2048;
        this.sun.shadow.camera.near = 10;
        this.sun.shadow.camera.far = 400;
        this.sun.shadow.camera.left = -150;
        this.sun.shadow.camera.right = 150;
        this.sun.shadow.camera.top = 150;
        this.sun.shadow.camera.bottom = -150;
        this.scene.add(this.sun);

        window.addEventListener('resize', () => this.onWindowResize());
    }

    onWindowResize() {
        this.camera.aspect = window.innerWidth / window.innerHeight;
        this.camera.updateProjectionMatrix();
        this.renderer.setSize(window.innerWidth, window.innerHeight);
    }

    // ========== Physics Setup ==========
    initPhysics() {
        this.world = new this.CANNON.World();
        this.world.gravity.set(0, -25, 0);
        this.world.broadphase = new this.CANNON.SAPBroadphase(this.world);
        this.world.solver.iterations = 10;

        this.groundMat = new this.CANNON.Material('ground');
        this.playerMat = new this.CANNON.Material('player');
        this.world.addContactMaterial(new this.CANNON.ContactMaterial(this.groundMat, this.playerMat, {
            friction: 0.3,
            restitution: 0.05
        }));

        const groundBody = new this.CANNON.Body({ mass: 0, material: this.groundMat });
        groundBody.addShape(new this.CANNON.Plane());
        groundBody.quaternion.setFromAxisAngle(new this.CANNON.Vec3(1, 0, 0), -Math.PI / 2);
        this.world.addBody(groundBody);
    }

    // ========== Terrain Setup ==========
    initTerrain() {
        const MAP_SIZE = this.config.mapSize;
        const terrainColors = {
            grass: 0x3a7d44,
            snow: 0xdcdcdc,
            desert: 0xc2a863,
            jungle: 0x2d5a27
        };
        const terrainTypes = ['grass', 'snow', 'desert', 'jungle'];
        const zoneSize = MAP_SIZE / 2;

        for (let i = 0; i < 4; i++) {
            const x = (i % 2 === 0 ? -1 : 1) * zoneSize / 2;
            const z = (i < 2 ? -1 : 1) * zoneSize / 2;
            const type = terrainTypes[i];

            const mesh = new THREE.Mesh(
                new THREE.PlaneGeometry(zoneSize, zoneSize),
                new THREE.MeshStandardMaterial({ color: terrainColors[type], roughness: 0.9 })
            );
            mesh.rotation.x = -Math.PI / 2;
            mesh.position.set(x, 0, z);
            mesh.receiveShadow = true;
            this.scene.add(mesh);

            this.terrainZones.push({ type, center: new THREE.Vector3(x, 0, z), size: zoneSize });
        }

        this.createWalls();
    }

    createWalls() {
        const MAP_SIZE = this.config.mapSize;
        const wallHeight = 25;

        const createWall = (sx, sy, sz, px, py, pz) => {
            const mesh = new THREE.Mesh(
                new THREE.BoxGeometry(sx, sy, sz),
                new THREE.MeshStandardMaterial({ color: 0x444444 })
            );
            mesh.position.set(px, py, pz);
            mesh.castShadow = true;
            this.scene.add(mesh);

            const body = new this.CANNON.Body({ mass: 0 });
            body.addShape(new this.CANNON.Box(new this.CANNON.Vec3(sx / 2, sy / 2, sz / 2)));
            body.position.set(px, py, pz);
            this.world.addBody(body);
        };

        createWall(MAP_SIZE + 4, wallHeight, 2, 0, wallHeight / 2, -MAP_SIZE / 2 - 1);
        createWall(MAP_SIZE + 4, wallHeight, 2, 0, wallHeight / 2, MAP_SIZE / 2 + 1);
        createWall(2, wallHeight, MAP_SIZE, -MAP_SIZE / 2 - 1, wallHeight / 2, 0);
        createWall(2, wallHeight, MAP_SIZE, MAP_SIZE / 2 + 1, wallHeight / 2, 0);
    }

    // ========== Game Objects ==========
    initGameObjects() {
        const houseSpots = [
            new THREE.Vector3(45, 0, 45), new THREE.Vector3(-45, 0, -45),
            new THREE.Vector3(45, 0, -45), new THREE.Vector3(-45, 0, 45),
            new THREE.Vector3(0, 0, 65), new THREE.Vector3(0, 0, -65),
            new THREE.Vector3(65, 0, 0), new THREE.Vector3(-65, 0, 0),
            new THREE.Vector3(30, 0, 0), new THREE.Vector3(-30, 0, 0)
        ];
        houseSpots.forEach((p, idx) => this.createHouse(p, idx));

        const MAP_SIZE = this.config.mapSize;
        for (let i = 0; i < 60; i++) {
            const x = (Math.random() - 0.5) * MAP_SIZE * 0.9;
            const z = (Math.random() - 0.5) * MAP_SIZE * 0.9;
            const tooClose = houseSpots.some(hp => Math.abs(x - hp.x) < 15 && Math.abs(z - hp.z) < 15);
            if (!tooClose) this.createTree(new THREE.Vector3(x, 0, z));
        }

        for (const pickup of this.pickups) {
            if (!pickup.collected) {
                this.createPickup(pickup);
            }
        }
    }

    createBox(sx, sy, sz, px, py, pz, color, castShadow = true) {
        const mesh = new THREE.Mesh(
            new THREE.BoxGeometry(sx, sy, sz),
            new THREE.MeshStandardMaterial({ color })
        );
        mesh.position.set(px, py, pz);
        mesh.castShadow = castShadow;
        mesh.receiveShadow = true;
        this.scene.add(mesh);

        const body = new this.CANNON.Body({ mass: 0 });
        body.addShape(new this.CANNON.Box(new this.CANNON.Vec3(sx / 2, sy / 2, sz / 2)));
        body.position.set(px, py, pz);
        this.world.addBody(body);

        return { mesh, body };
    }

    createHouse(pos, houseIdx) {
        const w = 10, h = 6, d = 10;
        const wallColor = 0x8b7355;
        const roofColor = 0x5c4033;

        this.createBox(w, h, 0.4, pos.x, h / 2, pos.z - d / 2, wallColor);
        this.createBox(w, h, 0.4, pos.x, h / 2, pos.z + d / 2, wallColor);
        this.createBox(0.4, h, d, pos.x - w / 2, h / 2, pos.z, wallColor);

        const doorW = 1.8, doorH = 3.5;
        const sideLen = (d - doorW) / 2;
        this.createBox(0.4, h, sideLen, pos.x + w / 2, h / 2, pos.z - sideLen / 2 - doorW / 2, wallColor);
        this.createBox(0.4, h, sideLen, pos.x + w / 2, h / 2, pos.z + sideLen / 2 + doorW / 2, wallColor);
        this.createBox(0.4, h - doorH, doorW, pos.x + w / 2, h - (h - doorH) / 2, pos.z, wallColor);

        const roof = new THREE.Mesh(
            new THREE.BoxGeometry(w + 1.5, 0.4, d + 1.5),
            new THREE.MeshStandardMaterial({ color: roofColor })
        );
        roof.position.set(pos.x, h + 0.2, pos.z);
        roof.castShadow = true;
        roof.receiveShadow = true;
        this.scene.add(roof);

        const floor = new THREE.Mesh(
            new THREE.PlaneGeometry(w - 0.5, d - 0.5),
            new THREE.MeshStandardMaterial({ color: 0x654321 })
        );
        floor.rotation.x = -Math.PI / 2;
        floor.position.set(pos.x, 0.02, pos.z);
        floor.receiveShadow = true;
        this.scene.add(floor);

        const doorId = `door_${houseIdx}`;
        const doorMesh = new THREE.Mesh(
            new THREE.BoxGeometry(0.2, doorH, doorW),
            new THREE.MeshStandardMaterial({ color: 0x4a3728 })
        );
        doorMesh.position.set(pos.x + w / 2 + 0.15, doorH / 2, pos.z);
        doorMesh.castShadow = true;
        this.scene.add(doorMesh);

        const doorBody = new this.CANNON.Body({ mass: 0 });
        doorBody.addShape(new this.CANNON.Box(new this.CANNON.Vec3(0.1, doorH / 2, doorW / 2)));
        doorBody.position.copy(doorMesh.position);
        this.world.addBody(doorBody);

        this.doors[doorId] = {
            id: doorId,
            mesh: doorMesh,
            body: doorBody,
            isOpen: false,
            hinge: new THREE.Vector3(pos.x + w / 2, 0, pos.z + doorW / 2),
            currentAngle: 0,
            targetAngle: 0,
            openAngle: Math.PI / 2,
            position: pos.clone()
        };

        this.housePositions.push(pos.clone());
    }

    createPickup(pickupData) {
        let mesh;
        const materials = {
            weapon: new THREE.MeshStandardMaterial({ color: 0x333333, metalness: 0.8 }),
            medkit: new THREE.MeshStandardMaterial({ color: 0xff3333, emissive: 0x330000 }),
            armor: new THREE.MeshStandardMaterial({ color: 0x3399ff, metalness: 0.5 }),
            ammo: new THREE.MeshStandardMaterial({ color: 0xffaa00, metalness: 0.6 })
        };

        switch (pickupData.type) {
            case 'weapon':
                const group = new THREE.Group();
                const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.6, 8), materials.weapon);
                barrel.rotation.z = Math.PI / 2;
                group.add(barrel);
                const stock = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.12, 0.1), materials.weapon);
                stock.position.x = -0.15;
                group.add(stock);
                mesh = group;
                break;
            case 'medkit':
                mesh = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.2, 0.3), materials.medkit);
                break;
            case 'armor':
                mesh = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.4, 0.18), materials.armor);
                break;
            case 'ammo':
                mesh = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.12, 0.25), materials.ammo);
                break;
        }

        mesh.position.set(pickupData.x, pickupData.y, pickupData.z);
        mesh.castShadow = true;
        this.scene.add(mesh);
        this.pickupMeshes[pickupData.id] = mesh;
    }

    createTree(pos) {
        const trunkH = 3 + Math.random() * 2;
        const trunk = new THREE.Mesh(
            new THREE.CylinderGeometry(0.25, 0.35, trunkH, 8),
            new THREE.MeshStandardMaterial({ color: 0x4a3728 })
        );
        trunk.position.set(pos.x, trunkH / 2, pos.z);
        trunk.castShadow = true;
        this.scene.add(trunk);

        const foliage = new THREE.Mesh(
            new THREE.ConeGeometry(1.8, 4.5, 8),
            new THREE.MeshStandardMaterial({ color: 0x228b22 })
        );
        foliage.position.set(pos.x, trunkH + 2.2, pos.z);
        foliage.castShadow = true;
        this.scene.add(foliage);

        const body = new this.CANNON.Body({ mass: 0 });
        body.addShape(new this.CANNON.Cylinder(0.35, 0.35, trunkH, 8));
        body.position.set(pos.x, trunkH / 2, pos.z);
        this.world.addBody(body);
    }

    // ========== Player Setup ==========
    initLocalPlayer() {
        this.localPlayerMesh = this.createPlayerModel(this.localPlayer.color, true);
        this.localPlayerMesh.position.set(this.localPlayer.x, this.localPlayer.y, this.localPlayer.z);
        this.localPlayerMesh.visible = false;
        this.scene.add(this.localPlayerMesh);
    }

    createPlayerModel(color, isLocal) {
        const group = new THREE.Group();

        const bodyMat = new THREE.MeshStandardMaterial({ color });
        const skinMat = new THREE.MeshStandardMaterial({ color: 0xffdbac });

        const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.32, 1.1, 12), bodyMat);
        torso.position.y = 0.55;
        torso.castShadow = true;
        group.add(torso);

        const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 16, 16), skinMat);
        head.position.y = 1.35;
        head.castShadow = true;
        group.add(head);

        if (!isLocal) {
            const gun = new THREE.Mesh(
                new THREE.BoxGeometry(0.08, 0.08, 0.45),
                new THREE.MeshStandardMaterial({ color: 0x333333 })
            );
            gun.position.set(0.3, 0.6, -0.25);
            group.add(gun);
        }

        return group;
    }

    // ========== Parachute ==========
    initParachute() {
        this.parachute = new THREE.Group();
        const canopy = new THREE.Mesh(
            new THREE.SphereGeometry(2.2, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2),
            new THREE.MeshStandardMaterial({ color: 0x4488ff, side: THREE.DoubleSide, transparent: true, opacity: 0.85 })
        );
        canopy.rotation.x = Math.PI;
        canopy.position.y = 3.5;
        this.parachute.add(canopy);
        this.parachute.visible = false;
        this.scene.add(this.parachute);
    }

    // ========== Safe Zone ==========
    initSafeZone() {
        this.safeZoneMesh = new THREE.Mesh(
            new THREE.RingGeometry(this.safeZoneRadius - 1, this.safeZoneRadius + 1, 64),
            new THREE.MeshBasicMaterial({ color: 0x00ff00, side: THREE.DoubleSide, transparent: true, opacity: 0.25 })
        );
        this.safeZoneMesh.rotation.x = -Math.PI / 2;
        this.safeZoneMesh.position.set(this.safeZoneCenter.x, 0.2, this.safeZoneCenter.z);
        this.scene.add(this.safeZoneMesh);
    }

    updateSafeZoneMesh() {
        this.scene.remove(this.safeZoneMesh);
        this.safeZoneMesh = new THREE.Mesh(
            new THREE.RingGeometry(this.safeZoneRadius - 1, this.safeZoneRadius + 1, 64),
            new THREE.MeshBasicMaterial({ color: 0x00ff00, side: THREE.DoubleSide, transparent: true, opacity: 0.25 })
        );
        this.safeZoneMesh.rotation.x = -Math.PI / 2;
        this.safeZoneMesh.position.set(this.safeZoneCenter.x, 0.2, this.safeZoneCenter.z);
        this.scene.add(this.safeZoneMesh);
    }

    // ========== Controls ==========
    initControls() {
        this.raycaster = new THREE.Raycaster();

        document.addEventListener('keydown', (e) => this.onKeyDown(e));
        document.addEventListener('keyup', (e) => this.onKeyUp(e));
        document.addEventListener('mousemove', (e) => this.onMouseMove(e));
        document.addEventListener('pointerlockchange', () => this.onPointerLockChange());

        this.renderer.domElement.addEventListener('click', () => {
            if (this.gameState === this.state.GROUND && !this.isGameOver && this.localPlayer.isAlive) {
                this.renderer.domElement.requestPointerLock();
            }
        });

        window.addEventListener('mousedown', (e) => {
            if (e.button === 0) {
                this.mouseDown = true;
                if (this.gameState === this.state.GROUND && this.localPlayer.isAlive) {
                    this.shoot();
                }
            }
        });

        window.addEventListener('mouseup', (e) => {
            if (e.button === 0) this.mouseDown = false;
        });
    }

    onKeyDown(e) {
        if (this.isGameOver && e.code !== 'Tab') return;

        if (this.gameState === this.state.PARACHUTE) {
            if (e.code === 'Space' && !this.jumpPressed) {
                this.jumpPressed = true;
                document.getElementById('instructions').textContent = "按 F 开伞 | WASD 控制方向";
            } else if (e.code === 'KeyF' && this.jumpPressed && !this.parachuteOpen) {
                this.parachuteOpen = true;
                this.parachute.visible = true;
                document.getElementById('instructions').textContent = "滑翔中... WASD 控制方向";
            }
        }

        switch (e.code) {
            case 'KeyW': this.keys.w = true; break;
            case 'KeyA': this.keys.a = true; break;
            case 'KeyS': this.keys.s = true; break;
            case 'KeyD': this.keys.d = true; break;
            case 'Space': this.keys.space = true; e.preventDefault(); break;
            case 'ShiftLeft':
            case 'ShiftRight': this.keys.shift = true; break;
            case 'Tab':
                e.preventDefault();
                this.updateScoreboard();
                document.getElementById('scoreboard').style.display = 'block';
                break;
            case 'KeyR':
                if (this.gameState === this.state.GROUND) {
                    this.tryReload();
                }
                break;
            case 'KeyE':
                if (this.gameState === this.state.GROUND) this.tryPickup();
                break;
            case 'KeyF':
                if (this.gameState === this.state.GROUND) {
                    this.tryOpenDoor();
                }
                break;
            case "KeyH" : 
                this.useMedkit();
                break;             
        }
    }

    useMedkit() {
        if (!this.localPlayer || !this.localPlayer.isAlive) return;
        
        if (this.localPlayer.health >= 100) {
            console.log('Health is already full!');
            return;
        }
        
        if (!this.inventory.medkits || this.inventory.medkits <= 0) {
            console.log('No medkits available!');
            // Show warning to player
            const warning = document.createElement('div');
            warning.className = 'no-ammo-warning';
            warning.textContent = '⚠️ 没有医疗包！';
            document.body.appendChild(warning);
            setTimeout(() => warning.remove(), 1500);
            return;
        }
        
        // Use medkit
        this.inventory.medkits--;
        this.localPlayer.health = Math.min(100, this.localPlayer.health + 50);
        
        // Update UI
        this.updateAllUI();
        
        // Play sound
        this.audioManager.play('pickup');
        
        // Show notification
        const notification = document.createElement('div');
        notification.className = 'pickup-notification';
        notification.textContent = '💊 使用医疗包 +50HP';
        document.body.appendChild(notification);
        setTimeout(() => {
            notification.style.opacity = '0';
            notification.style.transition = 'opacity 0.3s';
            setTimeout(() => notification.remove(), 300);
        }, 1500);
        
        // Notify server
        this.socket.emit('use_medkit', {});
        
        console.log('Used medkit! Health:', this.localPlayer.health, 'Remaining:', this.inventory.medkits);
    }

    onKeyUp(e) {
        switch (e.code) {
            case 'KeyW': this.keys.w = false; break;
            case 'KeyA': this.keys.a = false; break;
            case 'KeyS': this.keys.s = false; break;
            case 'KeyD': this.keys.d = false; break;
            case 'Space': this.keys.space = false; break;
            case 'ShiftLeft':
            case 'ShiftRight': this.keys.shift = false; break;
            case 'Tab': document.getElementById('scoreboard').style.display = 'none'; break;
        }
    }

    onMouseMove(e) {
        if (this.isLocked && this.gameState === this.state.GROUND && this.localPlayer.isAlive) {
            const sens = 0.002 * this.config.sensitivity;
            this.euler.y -= e.movementX * sens;
            this.euler.x -= e.movementY * sens;
            this.euler.x = Math.max(-Math.PI / 2.2, Math.min(Math.PI / 2.2, this.euler.x));
        }
    }

    onPointerLockChange() {
        this.isLocked = document.pointerLockElement === this.renderer.domElement;
    }

    // ========== Minimap ==========
    initMinimap() {
        this.mmCanvas = document.getElementById('minimapCanvas');
        this.mmCtx = this.mmCanvas.getContext('2d');
        this.mmCanvas.width = 180;
        this.mmCanvas.height = 180;
    }

    drawMinimap() {
        const size = this.mmCanvas.width;
        const MAP_SIZE = this.config.mapSize;

        const w2m = (pos) => ({
            x: ((pos.x + MAP_SIZE / 2) / MAP_SIZE) * size,
            y: ((-pos.z + MAP_SIZE / 2) / MAP_SIZE) * size
        });

        this.mmCtx.fillStyle = '#111';
        this.mmCtx.fillRect(0, 0, size, size);

        const zColors = { grass: '#2a5a34', snow: '#999', desert: '#8a7a53', jungle: '#1d4a27' };
        for (const z of this.terrainZones) {
            const p = w2m(z.center);
            const s = (z.size / MAP_SIZE) * size;
            this.mmCtx.fillStyle = zColors[z.type];
            this.mmCtx.fillRect(p.x - s / 2, p.y - s / 2, s, s);
        }

        const sp = w2m(this.safeZoneCenter);
        const sr = (this.safeZoneRadius / MAP_SIZE) * size * 2;
        this.mmCtx.beginPath();
        this.mmCtx.arc(sp.x, sp.y, sr, 0, Math.PI * 2);
        this.mmCtx.strokeStyle = '#0f0';
        this.mmCtx.lineWidth = 2;
        this.mmCtx.stroke();

        this.mmCtx.fillStyle = '#654';
        for (const h of this.housePositions) {
            const p = w2m(h);
            this.mmCtx.fillRect(p.x - 4, p.y - 4, 8, 8);
        }

        for (const [id, remote] of Object.entries(this.remotePlayers)) {
            if (!remote.data.isAlive) continue;
            const pos = w2m(remote.mesh.position);
            this.mmCtx.fillStyle = '#' + remote.data.color.toString(16).padStart(6, '0');
            this.mmCtx.beginPath();
            this.mmCtx.arc(pos.x, pos.y, 3, 0, Math.PI * 2);
            this.mmCtx.fill();
        }

        if (this.localPlayer.isAlive) {
            const localPos = w2m({ x: this.localPlayer.x, z: this.localPlayer.z });
            this.mmCtx.save();
            this.mmCtx.translate(localPos.x, localPos.y);
            this.mmCtx.rotate(-this.euler.y);
            this.mmCtx.fillStyle = '#fff';
            this.mmCtx.beginPath();
            this.mmCtx.moveTo(0, -7);
            this.mmCtx.lineTo(-5, 5);
            this.mmCtx.lineTo(5, 5);
            this.mmCtx.closePath();
            this.mmCtx.fill();
            this.mmCtx.restore();
        }

        this.mmCtx.strokeStyle = '#0f0';
        this.mmCtx.lineWidth = 2;
        this.mmCtx.strokeRect(1, 1, size - 2, size - 2);
    }

    // ========== Bullet Trail System ==========
    createBulletTrail(origin, direction, isLocal) {
        const trailLength = 100;
        const end = origin.clone().add(direction.clone().multiplyScalar(trailLength));
        
        // Create bullet geometry (small sphere)
        const bulletGeometry = new THREE.SphereGeometry(0.05, 6, 6);
        const bulletMaterial = new THREE.MeshBasicMaterial({ 
            color: 0xffff00,
            transparent: true,
            opacity: 1.0
        });
        const bullet = new THREE.Mesh(bulletGeometry, bulletMaterial);
        bullet.position.copy(origin);
        this.scene.add(bullet);

        // Create trail line
        const trailGeometry = new THREE.BufferGeometry();
        const positions = new Float32Array(6);
        positions[0] = origin.x; positions[1] = origin.y; positions[2] = origin.z;
        positions[3] = origin.x; positions[4] = origin.y; positions[5] = origin.z;
        trailGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        
        const trailMaterial = new THREE.LineBasicMaterial({ 
            color: isLocal ? 0xffff00 : 0xff8800,
            transparent: true,
            opacity: 0.8
        });
        const trail = new THREE.Line(trailGeometry, trailMaterial);
        this.scene.add(trail);
        
        this.bulletTrails.push({
            bullet: bullet,
            trail: trail,
            start: origin.clone(),
            end: end.clone(),
            progress: 0,
            createdAt: Date.now()
        });

        this.createMuzzleFlash(origin);
    }

    updateBulletTrails() {
        const now = Date.now();
        const bulletSpeed = 0.25;
        const trailDuration = 200;
        
        for (let i = this.bulletTrails.length - 1; i >= 0; i--) {
            const trail = this.bulletTrails[i];
            const age = now - trail.createdAt;
            
            // Update bullet position
            trail.progress += bulletSpeed;
            if (trail.progress <= 1) {
                trail.bullet.position.lerpVectors(trail.start, trail.end, Math.min(trail.progress, 1));
                
                // Update trail line
                const positions = trail.trail.geometry.attributes.position.array;
                positions[3] = trail.bullet.position.x;
                positions[4] = trail.bullet.position.y;
                positions[5] = trail.bullet.position.z;
                trail.trail.geometry.attributes.position.needsUpdate = true;
            }
            
            // Fade out
            const opacity = Math.max(0, 1 - (age / trailDuration));
            trail.bullet.material.opacity = opacity;
            trail.trail.material.opacity = opacity * 0.8;
            
            // Remove old trails
            if (age > trailDuration) {
                this.scene.remove(trail.bullet);
                this.scene.remove(trail.trail);
                trail.bullet.geometry.dispose();
                trail.bullet.material.dispose();
                trail.trail.geometry.dispose();
                trail.trail.material.dispose();
                this.bulletTrails.splice(i, 1);
            }
        }
    }

    // ========== Combat ==========
    
    shoot() {
        if (!this.localPlayer.isAlive || !this.localPlayer.hasWeapon) {
            return;
        }
        
        if (this.isReloading) {
            return;
        }
        
        if (this.localPlayer.ammo <= 0) {
            this.audioManager.play('empty');
            this.showNoAmmoWarning();
            if (this.localPlayer.reserveAmmo > 0) {
                this.tryReload();
            }
            return;
        }
        
        const now = Date.now();
        if (now - this.lastShotTime < 100) return;
        this.lastShotTime = now;

        this.audioManager.play('gun');

        this.localPlayer.ammo--;

        const origin = this.camera.position.clone();
        const direction = new THREE.Vector3(0, 0, -1);
        direction.applyQuaternion(this.camera.quaternion);

        this.socket.emit('player_shoot', {
            origin: { x: origin.x, y: origin.y, z: origin.z },
            direction: { x: direction.x, y: direction.y, z: direction.z }
        });

        this.createBulletTrail(origin, direction, true);

        this.raycaster.set(origin, direction);
        
        const remoteMeshes = Object.values(this.remotePlayers)
            .filter(r => r.data.isAlive)
            .map(r => r.mesh);
        
        const hits = this.raycaster.intersectObjects(remoteMeshes, true);

        if (hits.length > 0) {
            for (const [id, remote] of Object.entries(this.remotePlayers)) {
                if (!remote.data.isAlive) continue;
                
                let obj = hits[0].object;
                while (obj) {
                    if (obj === remote.mesh) {
                        const damage = 18 + Math.random() * 12;
                        this.socket.emit('hit_player', {
                            targetId: id,
                            damage: damage
                        });
                        this.showHitMarker();
                        this.createHitEffect(hits[0].point);
                        return;
                    }
                    obj = obj.parent;
                }
            }
        }

        this.euler.x -= 0.015 + Math.random() * 0.015;
        this.updateAllUI();
    }

    createHitEffect(position) {
        const geometry = new THREE.SphereGeometry(0.15, 8, 8);
        const material = new THREE.MeshBasicMaterial({ 
            color: 0xff0000,
            transparent: true,
            opacity: 1.0
        });
        const hitSphere = new THREE.Mesh(geometry, material);
        hitSphere.position.copy(position);
        this.scene.add(hitSphere);

        let opacity = 1.0;
        const animate = () => {
            opacity -= 0.1;
            hitSphere.material.opacity = opacity;
            hitSphere.scale.multiplyScalar(1.15);
            
            if (opacity > 0) {
                requestAnimationFrame(animate);
            } else {
                this.scene.remove(hitSphere);
                geometry.dispose();
                material.dispose();
            }
        };
        requestAnimationFrame(animate);
    }

    showNoAmmoWarning() {
        const warning = document.createElement('div');
        warning.className = 'no-ammo-warning';
        warning.textContent = '⚠️ 弹药耗尽！按 R 换弹';
        document.body.appendChild(warning);
        setTimeout(() => warning.remove(), 1500);
        
        const ammoEl = document.getElementById('ammoCurrent');
        ammoEl.classList.add('empty');
        setTimeout(() => ammoEl.classList.remove('empty'), 500);
    }

    showHitMarker() {
        const marker = document.createElement('div');
        marker.style.cssText = `
            position: fixed;
            top: 50%;
            left: 50%;
            transform: translate(-50%, -50%);
            color: #ff0000;
            font-size: 36px;
            font-weight: bold;
            text-shadow: 0 0 10px #ff0000;
            pointer-events: none;
            z-index: 1000;
        `;
        marker.textContent = '×';
        document.body.appendChild(marker);
        setTimeout(() => marker.remove(), 100);
    }

    createMuzzleFlash(position) {
        const flash = new THREE.PointLight(0xffaa00, 3, 8);
        flash.position.copy(position);
        flash.position.y += 0.3;
        this.scene.add(flash);
        
        const flashGeometry = new THREE.SphereGeometry(0.12, 8, 8);
        const flashMaterial = new THREE.MeshBasicMaterial({ 
            color: 0xffff00,
            transparent: true,
            opacity: 1.0
        });
        const flashMesh = new THREE.Mesh(flashGeometry, flashMaterial);
        flashMesh.position.copy(position);
        flashMesh.position.y += 0.3;
        this.scene.add(flashMesh);
        
        setTimeout(() => {
            this.scene.remove(flash);
            this.scene.remove(flashMesh);
            flashGeometry.dispose();
            flashMaterial.dispose();
        }, 50);
    }

    flashPlayerRed(mesh) {
        mesh.traverse(child => {
            if (child.material) {
                const orig = child.material.color.getHex();
                child.material.color.setHex(0xff0000);
                setTimeout(() => child.material.color.setHex(orig), 80);
            }
        });
    }

    showDamageEffect() {
        const overlay = document.createElement('div');
        overlay.style.cssText = `
            position: fixed; top: 0; left: 0; width: 100%; height: 100%;
            pointer-events: none; z-index: 750;
            background: radial-gradient(ellipse at center, transparent 50%, rgba(255, 0, 0, 0.4) 100%);
        `;
        document.body.appendChild(overlay);
        setTimeout(() => overlay.remove(), 150);
    }

    showPickupNotification(type) {
        const names = { 
            weapon: '🔫 获得突击步枪', 
            medkit: '💊 获得医疗包', 
            armor: '🛡️ 获得防弹衣', 
            ammo: '📦 获得弹药 +30' 
        };
        
        const notification = document.createElement('div');
        notification.className = 'pickup-notification';
        notification.textContent = names[type] || '获得物品';
        document.body.appendChild(notification);
        
        setTimeout(() => {
            notification.style.opacity = '0';
            notification.style.transition = 'opacity 0.3s';
            setTimeout(() => notification.remove(), 300);
        }, 1500);
    }

    // ========== UI Updates ==========
    updateAllUI() {
        this.updateHealthUI();
        this.updateAmmoUI();
        this.updateEquipmentUI();
    }

    updateHealthUI() {
        const health = Math.max(0, Math.floor(this.localPlayer.health));
        const armor = Math.floor(this.localPlayer.armor);
        
        // Update health bar
        const healthBar = document.getElementById('healthBar');
        const healthValue = document.getElementById('healthValue');
        const healthRow = document.getElementById('healthRow');
        
        healthBar.style.width = health + '%';
        healthValue.textContent = health;
        
        if (health <= 30) {
            healthRow.classList.add('low-health');
        } else {
            healthRow.classList.remove('low-health');
        }
        
        // Update armor bar
        const armorBar = document.getElementById('armorBar');
        const armorValue = document.getElementById('armorValue');
        
        armorBar.style.width = armor + '%';
        armorValue.textContent = armor;
    }

    updateAmmoUI() {
        const ammoDisplay = document.getElementById('ammoDisplay');
        const ammoCurrent = document.getElementById('ammoCurrent');
        const ammoReserve = document.getElementById('ammoReserve');
        const weaponName = document.getElementById('weaponName');
        
        if (this.localPlayer.hasWeapon) {
            ammoDisplay.classList.remove('hidden');
            ammoDisplay.classList.add('has-weapon');
            
            ammoCurrent.textContent = this.localPlayer.ammo;
            ammoReserve.textContent = this.localPlayer.reserveAmmo;
            weaponName.textContent = this.inventory.weaponName || '突击步枪';
            
            // Color based on ammo level
            ammoCurrent.classList.remove('low', 'empty');
            if (this.localPlayer.ammo === 0) {
                ammoCurrent.classList.add('empty');
            } else if (this.localPlayer.ammo <= 5) {
                ammoCurrent.classList.add('low');
            }
        } else {
            ammoDisplay.classList.add('hidden');
        }
    }

    updateEquipmentUI() {
        // Weapon slot
        const weaponSlot = document.getElementById('weaponSlot');
        const weaponDisplay = document.getElementById('weaponDisplay');
        if (this.localPlayer.hasWeapon) {
            weaponSlot.classList.add('has-item');
            weaponDisplay.textContent = this.inventory.weaponName || '突击步枪';
        } else {
            weaponSlot.classList.remove('has-item');
            weaponDisplay.textContent = '无';
        }

        // Armor slot
        const armorSlot = document.getElementById('armorSlot');
        const armorDisplay = document.getElementById('armorDisplay');
        if (this.localPlayer.armor > 0) {
            armorSlot.classList.add('has-item');
            armorDisplay.textContent = Math.floor(this.localPlayer.armor);
        } else {
            armorSlot.classList.remove('has-item');
            armorDisplay.textContent = '0';
        }

        // Reserve ammo slot
        const ammoSlot = document.getElementById('ammoSlot');
        const reserveDisplay = document.getElementById('reserveDisplay');
        if (this.localPlayer.reserveAmmo > 0) {
            ammoSlot.classList.add('has-item');
            reserveDisplay.textContent = this.localPlayer.reserveAmmo;
        } else {
            ammoSlot.classList.remove('has-item');
            reserveDisplay.textContent = '0';
        }

        // Medkit slot
        const medkitSlot = document.getElementById('medkitSlot');
        const medkitDisplay = document.getElementById('medkitDisplay');
        if (this.inventory.medkits > 0) {
            medkitSlot.classList.add('has-item');
            medkitDisplay.textContent = this.inventory.medkits;
        } else {
            medkitSlot.classList.remove('has-item');
            medkitDisplay.textContent = '0';
        }
    }

    addKillFeedEntry(killer, victim, isLocalVictim) {
        const msg = document.createElement('div');
        msg.className = 'kill-entry';
        
        if (killer) {
            msg.textContent = `${killer} 击杀了 ${victim}`;
            msg.style.color = isLocalVictim ? '#ff4444' : '#fff';
        } else {
            msg.textContent = `${victim} 被毒圈淘汰`;
            msg.style.color = isLocalVictim ? '#ff4444' : '#ff8844';
        }

        const feed = document.getElementById('killFeed');
        feed.appendChild(msg);
        while (feed.children.length > 5) feed.removeChild(feed.firstChild);
        setTimeout(() => msg.style.opacity = '0', 3000);
        setTimeout(() => msg.parentNode && feed.removeChild(msg), 3500);
    }

    // ========== Interactions ==========
    tryOpenDoor() {
        const playerPos = new THREE.Vector3(this.localPlayer.x, this.localPlayer.y, this.localPlayer.z);
        
        for (const [doorId, door] of Object.entries(this.doors)) {
            if (door.position && playerPos.distanceTo(door.position) < 8) {
                this.socket.emit('toggle_door', { doorId });
                return;
            }
        }
    }

    tryPickup() {
        const playerPos = new THREE.Vector3(this.localPlayer.x, this.localPlayer.y, this.localPlayer.z);
        
        for (const pickup of this.pickups) {
            if (pickup.collected) continue;
            
            const pickupPos = new THREE.Vector3(pickup.x, pickup.y, pickup.z);
            if (playerPos.distanceTo(pickupPos) < 2.5) {
                this.socket.emit('collect_pickup', { pickupId: pickup.id });
                this.audioManager.play('pickup');
                return;
            }
        }
    }

    tryReload() {
        if (!this.localPlayer.hasWeapon) return;
        if (this.isReloading) return;
        if (this.localPlayer.ammo >= 30) return;
        if (this.localPlayer.reserveAmmo <= 0) {
            const prompt = document.getElementById('prompt');
            prompt.textContent = '⚠️ 没有备用弹药！';
            prompt.style.display = 'block';
            prompt.style.color = '#ff4444';
            setTimeout(() => {
                prompt.style.display = 'none';
                prompt.style.color = '';
            }, 1500);
            return;
        }

        this.isReloading = true;
        this.reloadStartTime = Date.now();
        this.audioManager.play('reload');

        const indicator = document.getElementById('reloadIndicator');
        indicator.classList.remove('hidden');

        const updateProgress = () => {
            const elapsed = Date.now() - this.reloadStartTime;
            const progress = Math.min(100, (elapsed / this.reloadTime) * 100);
            document.getElementById('reloadProgress').style.width = progress + '%';

            if (elapsed < this.reloadTime && this.isReloading) {
                requestAnimationFrame(updateProgress);
            } else if (this.isReloading) {
                this.isReloading = false;
                indicator.classList.add('hidden');
                this.socket.emit('reload', {});
                this.audioManager.play('reload');
            }
        };
        requestAnimationFrame(updateProgress);
    }

    checkInteractables() {
        if (!this.localPlayer.isAlive) return;

        const playerPos = new THREE.Vector3(this.localPlayer.x, this.localPlayer.y, this.localPlayer.z);

        let nearDoor = false;
        for (const [doorId, door] of Object.entries(this.doors)) {
            if (door.position && playerPos.distanceTo(door.position) < 8) {
                document.getElementById('prompt').textContent = `[F] ${door.isOpen ? '关门' : '开门'}`;
                document.getElementById('prompt').style.display = 'block';
                nearDoor = true;
                break;
            }
        }
        if (!nearDoor && !this.isReloading) {
            const prompt = document.getElementById('prompt');
            if (prompt.style.color !== 'rgb(255, 68, 68)') {
                prompt.style.display = 'none';
            }
        }

        let nearPickup = null;
        for (const pickup of this.pickups) {
            if (pickup.collected) continue;
            
            const pickupPos = new THREE.Vector3(pickup.x, pickup.y, pickup.z);
            if (playerPos.distanceTo(pickupPos) < 2.5) {
                nearPickup = pickup;
                break;
            }
        }
        
        const pickupEl = document.getElementById('pickup');
        if (nearPickup) {
            const names = { weapon: '突击步枪', medkit: '医疗包 (+50HP)', armor: '防弹衣 (+50护甲)', ammo: '弹药 (+30发)' };
            pickupEl.innerHTML = `[E] 拾取: <span style="color:#ff0">${names[nearPickup.type]}</span>`;
            pickupEl.style.display = 'block';
        } else {
            pickupEl.style.display = 'none';
        }
    }

    updateDoors(dt) {
        for (const [doorId, door] of Object.entries(this.doors)) {
            if (!door.mesh) continue;
            
            const diff = door.targetAngle - door.currentAngle;
            if (Math.abs(diff) > 0.01) {
                door.currentAngle += Math.sign(diff) * Math.min(Math.abs(diff), 4 * dt);

                const offset = new THREE.Vector3(0, 0, 0.9);
                offset.applyAxisAngle(new THREE.Vector3(0, 1, 0), door.currentAngle);

                door.mesh.rotation.y = door.currentAngle;
                door.mesh.position.x = door.hinge.x + offset.x;
                door.mesh.position.z = door.hinge.z + offset.z;

                if (door.body) {
                    door.body.position.set(
                        door.isOpen ? -1000 : door.mesh.position.x,
                        door.mesh.position.y,
                        door.isOpen ? -1000 : door.mesh.position.z
                    );
                }
            }
        }
    }

    // ========== Scoreboard ==========
    updateScoreboard() {
        const el = document.getElementById('scoreboard');
        el.innerHTML = '<h3>📊 玩家列表</h3>';

        const localDiv = document.createElement('div');
        localDiv.className = 'scoreboard-entry' + (this.localPlayer.isAlive ? '' : ' dead');
        const localCol = '#' + this.localPlayer.color.toString(16).padStart(6, '0');
        localDiv.innerHTML = `<span><span style="color:${localCol}">●</span> ${this.username} <span style="color:#4f4">(你)</span></span><span>HP: ${Math.floor(this.localPlayer.health)} | K: ${this.localPlayer.kills || 0}</span>`;
        el.appendChild(localDiv);

        for (const [id, remote] of Object.entries(this.remotePlayers)) {
            const div = document.createElement('div');
            div.className = 'scoreboard-entry' + (remote.data.isAlive ? '' : ' dead');
            const col = '#' + remote.data.color.toString(16).padStart(6, '0');
            div.innerHTML = `<span><span style="color:${col}">●</span> ${remote.data.username}</span><span>HP: ${Math.floor(remote.data.health)} | K: ${remote.data.kills || 0}</span>`;
            el.appendChild(div);
        }

        const aliveCount = (this.localPlayer.isAlive ? 1 : 0) + 
            Object.values(this.remotePlayers).filter(r => r.data.isAlive).length;
        
        const count = document.createElement('div');
        count.className = 'scoreboard-total';
        count.textContent = `剩余: ${aliveCount}`;
        el.appendChild(count);
    }

    // ========== Player Movement ==========
    updateParachute(dt) {
        if (!this.jumpPressed) {
            this.localPlayer.y -= 0.3 * dt;
        } else {
            if (!this.parachuteOpen) {
                this.fallSpeed = Math.min(this.fallSpeed + 35 * dt, 45);
            } else {
                this.fallSpeed = Math.max(this.fallSpeed - 25 * dt, 6);
            }

            const moveSpd = this.parachuteOpen ? 12 : 25;
            const fwd = new THREE.Vector3(0, 0, -1).applyEuler(this.euler);
            const right = new THREE.Vector3(1, 0, 0).applyEuler(this.euler);

            if (this.keys.w) {
                this.localPlayer.x += fwd.x * moveSpd * dt;
                this.localPlayer.z += fwd.z * moveSpd * dt;
            }
            if (this.keys.s) {
                this.localPlayer.x -= fwd.x * moveSpd * dt;
                this.localPlayer.z -= fwd.z * moveSpd * dt;
            }
            if (this.keys.a) {
                this.localPlayer.x -= right.x * moveSpd * dt;
                this.localPlayer.z -= right.z * moveSpd * dt;
            }
            if (this.keys.d) {
                this.localPlayer.x += right.x * moveSpd * dt;
                this.localPlayer.z += right.z * moveSpd * dt;
            }

            this.localPlayer.y -= this.fallSpeed * dt;
        }

        this.camera.position.set(this.localPlayer.x, this.localPlayer.y + 1.5, this.localPlayer.z);
        this.camera.rotation.copy(this.euler);
        this.localPlayerMesh.position.set(this.localPlayer.x, this.localPlayer.y, this.localPlayer.z);

        if (this.parachuteOpen) {
            this.parachute.position.set(this.localPlayer.x, this.localPlayer.y, this.localPlayer.z);
            this.parachute.rotation.y = this.euler.y;
        }

        document.getElementById('height').textContent = `高度: ${Math.max(0, Math.floor(this.localPlayer.y))}m`;

        if (this.localPlayer.y <= 1.2) {
            this.localPlayer.y = 0.9;

            this.playerBody = new this.CANNON.Body({
                mass: 70,
                material: this.playerMat,
                linearDamping: 0.9,
                angularDamping: 0.99
            });
            this.playerBody.addShape(new this.CANNON.Cylinder(0.32, 0.32, 1.6, 12));
            this.playerBody.position.set(this.localPlayer.x, 0.9, this.localPlayer.z);
            this.playerBody.fixedRotation = true;
            this.world.addBody(this.playerBody);

            this.gameState = this.state.GROUND;
            this.parachute.visible = false;

            document.getElementById('instructions').textContent = "控制: WASD移动 | 鼠标射击 | 空格跳跃 | R换弹 | H治疗 | E拾取 | F开门 | Tab计分板";
            document.getElementById('height').classList.add('hidden');

            this.renderer.domElement.requestPointerLock();
            this.audioManager.play('pickup');
        }
    }

    movePlayer(dt) {
        if (!this.playerBody || !this.localPlayer.isAlive) return;

        const spd = this.keys.shift ? 9 : 6;
        const fwd = new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(0, this.euler.y, 0));
        const right = new THREE.Vector3(1, 0, 0).applyEuler(new THREE.Euler(0, this.euler.y, 0));

        const vel = new THREE.Vector3();
        if (this.keys.w) vel.add(fwd);
        if (this.keys.s) vel.sub(fwd);
        if (this.keys.d) vel.add(right);
        if (this.keys.a) vel.sub(right);

        if (vel.length() > 0) {
            vel.normalize().multiplyScalar(spd);
            this.playerBody.velocity.x = vel.x;
            this.playerBody.velocity.z = vel.z;
        } else {
            this.playerBody.velocity.x *= 0.85;
            this.playerBody.velocity.z *= 0.85;
        }

        const onGround = Math.abs(this.playerBody.velocity.y) < 0.8 && this.playerBody.position.y < 1.8;
        if (this.keys.space && onGround) {
            this.playerBody.velocity.y = 8;
        }

        this.localPlayer.x = this.playerBody.position.x;
        this.localPlayer.y = this.playerBody.position.y;
        this.localPlayer.z = this.playerBody.position.z;

        this.camera.position.set(this.localPlayer.x, this.localPlayer.y + 0.65, this.localPlayer.z);
        this.camera.rotation.copy(this.euler);
        this.localPlayerMesh.position.set(this.localPlayer.x, this.localPlayer.y, this.localPlayer.z);
        this.localPlayerMesh.rotation.y = this.euler.y + Math.PI;
    }

    updateRemotePlayers(dt) {
        for (const [id, remote] of Object.entries(this.remotePlayers)) {
            remote.mesh.position.lerp(remote.targetPosition, 0.15);
            const angleDiff = remote.targetRotationY - remote.mesh.rotation.y;
            remote.mesh.rotation.y += angleDiff * 0.15;
        }
    }

    // ========== Poison Zone ==========
    isInSafeZone(pos) {
        const dx = pos.x - this.safeZoneCenter.x;
        const dz = pos.z - this.safeZoneCenter.z;
        return Math.sqrt(dx * dx + dz * dz) <= this.safeZoneRadius;
    }

    applyPoisonDamage(dt) {
        if (!this.localPlayer.isAlive) return;

        const playerPos = { x: this.localPlayer.x, z: this.localPlayer.z };
        const healthRow = document.getElementById('healthRow');

        if (this.isInSafeZone(playerPos)) {
            healthRow.classList.remove('in-poison');
            return;
        }

        healthRow.classList.add('in-poison');
        this.poisonTimer += dt;

        if (this.poisonTimer >= 1) {
            this.poisonTimer = 0;
            const damage = 6 + Math.floor((100 - this.safeZoneRadius) / 8);
            
            this.socket.emit('poison_damage', { damage });
            this.audioManager.play('poison');
        }
    }

    // ========== Network Updates ==========
    sendPositionUpdate() {
        const now = Date.now();
        if (now - this.lastUpdateTime < this.updateInterval) return;
        this.lastUpdateTime = now;

        this.socket.emit('player_update', {
            x: this.localPlayer.x,
            y: this.localPlayer.y,
            z: this.localPlayer.z,
            rotationY: this.euler.y,
            rotationX: this.euler.x,
            state: this.gameState
        });
    }

    // ========== Auto Fire ==========
    updateAutoFire() {
        if (this.mouseDown && this.gameState === this.state.GROUND && this.localPlayer.isAlive) {
            this.shoot();
        }
    }

    // ========== Main Loop ==========
    animate() {
        requestAnimationFrame(() => this.animate());

        const dt = Math.min(this.clock.getDelta(), 1 / 25);

        if (this.gameState === this.state.PARACHUTE) {
            this.updateParachute(dt);
        } else if (this.gameState === this.state.GROUND) {
            this.world.step(1 / 60, dt, 3);
            this.movePlayer(dt);
            this.applyPoisonDamage(dt);
            this.checkInteractables();
            this.updateDoors(dt);
            this.updateAutoFire();
        }

        this.updateRemotePlayers(dt);
        this.updateBulletTrails();
        this.sendPositionUpdate();
        this.updateNameTags();
        this.drawMinimap();

        const t = Date.now() * 0.001;
        for (const [id, mesh] of Object.entries(this.pickupMeshes)) {
            const pickup = this.pickups.find(p => p.id === id);
            if (pickup && !pickup.collected) {
                mesh.position.y = pickup.y + Math.sin(t * 2 + pickup.x) * 0.12;
                mesh.rotation.y = t;
            }
        }

        this.renderer.render(this.scene, this.camera);
    }
}

// ========== Start Game ==========
const game = new MultiplayerBattleRoyale();
game.init();
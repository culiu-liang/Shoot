from flask import Flask, render_template, request
from flask_socketio import SocketIO, emit
import random
import math
import uuid
import time

app = Flask(__name__)
app.config['SECRET_KEY'] = 'battle-royale-secret!'
socketio = SocketIO(app, cors_allowed_origins="*")

# Game State
players = {}
pickups = []
doors = {}
bullets = []
safe_zone = {
    'radius': 100,
    'center': {'x': 0, 'z': 0},
    'shrink_rate': 0.95,
    'last_shrink': time.time()
}

# Configuration
MAP_SIZE = 200
SHRINK_INTERVAL = 45  # seconds

# ============ PICKUP CONFIGURATION ============
# Increase these numbers to spawn more items!
NUM_WEAPONS = 25        # Was 12, now 25
NUM_MEDKITS = 25        # Was ~7, now 25
NUM_ARMOR = 20          # Was ~7, now 20
NUM_AMMO = 40           # Was ~15, now 40

# Ammo mounts
STARTING_AMMO = 30          # Ammo when picking up first weapon
STARTING_RESERVE = 90       # Reserve ammo with first weapon (was 60)
AMMO_PER_PICKUP = 60        # Ammo per ammo box (was 30)
MAGAZINE_SIZE = 30          # Bullets per magazine
# ==============================================

def generate_pickups():
    """Generate random pickups across the map"""
    global pickups
    pickups = []
    
    # House positions - guaranteed weapon spawns inside/near houses
    house_positions = [
        (45, 45), (-45, -45), (45, -45), (-45, 45),
        (0, 65), (0, -65), (65, 0), (-65, 0),
        (30, 0), (-30, 0)
    ]
    
    # Spawn weapons near houses (guaranteed spawns)
    for x, z in house_positions:
        pickups.append({
            'id': str(uuid.uuid4()),
            'type': 'weapon',
            'x': x + random.uniform(-3, 3),
            'y': 0.5,
            'z': z + random.uniform(-3, 3),
            'collected': False
        })
    
    # Spawn additional weapons randomly across the map
    extra_weapons = NUM_WEAPONS - len(house_positions)
    for _ in range(extra_weapons):
        pickups.append({
            'id': str(uuid.uuid4()),
            'type': 'weapon',
            'x': random.uniform(-MAP_SIZE/2 + 10, MAP_SIZE/2 - 10),
            'y': 0.5,
            'z': random.uniform(-MAP_SIZE/2 + 10, MAP_SIZE/2 - 10),
            'collected': False
        })
    
    # Spawn medkits
    for _ in range(NUM_MEDKITS):
        pickups.append({
            'id': str(uuid.uuid4()),
            'type': 'medkit',
            'x': random.uniform(-MAP_SIZE/2 + 10, MAP_SIZE/2 - 10),
            'y': 0.5,
            'z': random.uniform(-MAP_SIZE/2 + 10, MAP_SIZE/2 - 10),
            'collected': False
        })
    
    # Spawn armor
    for _ in range(NUM_ARMOR):
        pickups.append({
            'id': str(uuid.uuid4()),
            'type': 'armor',
            'x': random.uniform(-MAP_SIZE/2 + 10, MAP_SIZE/2 - 10),
            'y': 0.5,
            'z': random.uniform(-MAP_SIZE/2 + 10, MAP_SIZE/2 - 10),
            'collected': False
        })
    
    # Spawn ammo (more ammo boxes!)
    for _ in range(NUM_AMMO):
        pickups.append({
            'id': str(uuid.uuid4()),
            'type': 'ammo',
            'x': random.uniform(-MAP_SIZE/2 + 10, MAP_SIZE/2 - 10),
            'y': 0.5,
            'z': random.uniform(-MAP_SIZE/2 + 10, MAP_SIZE/2 - 10),
            'collected': False
        })
    
    print(f"Generated {len(pickups)} pickups: {NUM_WEAPONS} weapons, {NUM_MEDKITS} medkits, {NUM_ARMOR} armor, {NUM_AMMO} ammo")
    return pickups

def generate_doors():
    """Generate doors for houses"""
    global doors
    doors = {}
    
    house_positions = [
        (45, 45), (-45, -45), (45, -45), (-45, 45),
        (0, 65), (0, -65), (65, 0), (-65, 0),
        (30, 0), (-30, 0)
    ]
    
    for i, (hx, hz) in enumerate(house_positions):
        door_id = f"door_{i}"
        doors[door_id] = {
            'id': door_id,
            'x': hx + 6,
            'z': hz,
            'isOpen': False
        }
    
    return doors

def reset_game():
    """Reset the game state"""
    global safe_zone, pickups, doors
    
    safe_zone = {
        'radius': 100,
        'center': {'x': 0, 'z': 0},
        'shrink_rate': 0.95,
        'last_shrink': time.time()
    }
    
    generate_pickups()
    generate_doors()

def get_spawn_position():
    """Get a random spawn position at height for parachuting"""
    angle = random.uniform(0, 2 * math.pi)
    distance = random.uniform(20, 80)
    return {
        'x': math.cos(angle) * distance,
        'y': 100 + random.uniform(0, 20),
        'z': math.sin(angle) * distance
    }

def get_alive_count():
    """Count alive players"""
    return sum(1 for p in players.values() if p.get('isAlive', True))

def check_game_over():
    """Check if game is over (1 or fewer players alive)"""
    alive_players = [p for p in players.values() if p.get('isAlive', True)]
    if len(alive_players) == 1 and len(players) > 1:
        winner = alive_players[0]
        socketio.emit('game_over', {
            'winnerId': winner['id'],
            'winnerName': winner['username']
        })
        return True
    return False

# Initialize pickups and doors
generate_pickups()
generate_doors()

@app.route('/')
def index():
    return render_template('index.html')

@socketio.on('connect')
def handle_connect():
    print(f'Client connected: {request.sid}')

@socketio.on('disconnect')
def handle_disconnect():
    player_id = request.sid
    if player_id in players:
        username = players[player_id].get('username', 'Unknown')
        print(f'Player disconnected: {username}')
        
        emit('player_left', {
            'id': player_id,
            'username': username
        }, broadcast=True)
        
        del players[player_id]
        
        emit('player_count', {'count': get_alive_count()}, broadcast=True)

@socketio.on('join_game')
def handle_join(data):
    player_id = request.sid
    username = data.get('username', f'Player_{player_id[:6]}')
    
    spawn = get_spawn_position()
    
    colors = [0xff4444, 0x44ff44, 0x4444ff, 0xffff44, 0xff44ff, 0x44ffff, 0xff8844, 0x8844ff]
    
    players[player_id] = {
        'id': player_id,
        'username': username,
        'x': spawn['x'],
        'y': spawn['y'],
        'z': spawn['z'],
        'rotationY': 0,
        'rotationX': 0,
        'health': 100,
        'armor': 0,
        'hasWeapon': False,
        'ammo': 0,
        'reserveAmmo': 0,
        'medkits': 0,
        'kills': 0,
        'isAlive': True,
        'state': 'parachute',
        'color': random.choice(colors)
    }
    
    print(f'Player joined: {username}')
    
    emit('game_init', {
        'player': players[player_id],
        'players': players,
        'pickups': [p for p in pickups if not p['collected']],
        'doors': doors,
        'safeZone': safe_zone
    })
    
    emit('player_joined', players[player_id], broadcast=True, include_self=False)
    emit('player_count', {'count': get_alive_count()}, broadcast=True)

@socketio.on('player_update')
def handle_player_update(data):
    player_id = request.sid
    if player_id in players:
        players[player_id]['x'] = data['x']
        players[player_id]['y'] = data['y']
        players[player_id]['z'] = data['z']
        players[player_id]['rotationY'] = data.get('rotationY', 0)
        players[player_id]['rotationX'] = data.get('rotationX', 0)
        players[player_id]['state'] = data.get('state', 'ground')
        
        emit('player_moved', {
            'id': player_id,
            'x': data['x'],
            'y': data['y'],
            'z': data['z'],
            'rotationY': data.get('rotationY', 0),
            'isAlive': players[player_id]['isAlive'],
            'health': players[player_id]['health']
        }, broadcast=True, include_self=False)

@socketio.on('player_shoot')
def handle_shoot(data):
    player_id = request.sid
    if player_id not in players:
        return
    
    player = players[player_id]
    if not player['isAlive'] or not player['hasWeapon'] or player['ammo'] <= 0:
        return
    
    # Decrease ammo on server side
    player['ammo'] -= 1
    
    emit('player_shot', {
        'shooterId': player_id,
        'origin': data['origin'],
        'direction': data['direction']
    }, broadcast=True)

@socketio.on('hit_player')
def handle_hit(data):
    shooter_id = request.sid
    target_id = data['targetId']
    damage = data.get('damage', 25)
    
    if shooter_id not in players or target_id not in players:
        return
    
    target = players[target_id]
    shooter = players[shooter_id]
    
    if not target['isAlive']:
        return
    
    # Apply damage to armor first
    if target['armor'] > 0:
        armor_damage = min(target['armor'], damage)
        target['armor'] -= armor_damage
        damage -= armor_damage
    
    target['health'] -= damage
    target['health'] = max(0, target['health'])
    
    emit('player_damaged', {
        'targetId': target_id,
        'health': target['health'],
        'armor': target['armor'],
        'shooterId': shooter_id
    }, broadcast=True)
    
    if target['health'] <= 0:
        target['isAlive'] = False
        shooter['kills'] += 1
        
        emit('player_killed', {
            'victimId': target_id,
            'victimName': target['username'],
            'killerId': shooter_id,
            'killerName': shooter['username']
        }, broadcast=True)
        
        emit('player_count', {'count': get_alive_count()}, broadcast=True)
        check_game_over()

@socketio.on('poison_damage')
def handle_poison_damage(data):
    player_id = request.sid
    if player_id not in players:
        return
    
    player = players[player_id]
    if not player['isAlive']:
        return
    
    damage = data.get('damage', 5)
    player['health'] -= damage
    player['health'] = max(0, player['health'])
    
    emit('player_damaged', {
        'targetId': player_id,
        'health': player['health'],
        'armor': player['armor'],
        'shooterId': None,
        'isPoisonDamage': True
    })
    
    if player['health'] <= 0:
        player['isAlive'] = False
        
        emit('player_killed', {
            'victimId': player_id,
            'victimName': player['username'],
            'killerId': None,
            'killerName': '毒圈'
        }, broadcast=True)
        
        emit('player_count', {'count': get_alive_count()}, broadcast=True)
        check_game_over()

@socketio.on('collect_pickup')
def handle_collect_pickup(data):
    player_id = request.sid
    pickup_id = data['pickupId']
    
    if player_id not in players:
        return
    
    player = players[player_id]
    
    # Find pickup
    pickup = None
    for p in pickups:
        if p['id'] == pickup_id and not p['collected']:
            pickup = p
            break
    
    if not pickup:
        return
    
    # Apply pickup effect with INCREASED amounts
    if pickup['type'] == 'weapon':
        if not player['hasWeapon']:
            player['hasWeapon'] = True
            player['ammo'] = STARTING_AMMO
            player['reserveAmmo'] = STARTING_RESERVE
        else:
            # Already have weapon, just add ammo
            player['reserveAmmo'] += AMMO_PER_PICKUP
    elif pickup['type'] == 'medkit':
        # Don't auto-heal, just add to inventory
        player['medkits'] += 1
    elif pickup['type'] == 'armor':
        player['armor'] = min(100, player['armor'] + 50)
    elif pickup['type'] == 'ammo':
        player['reserveAmmo'] += AMMO_PER_PICKUP
    
    pickup['collected'] = True
    
    emit('pickup_collected', {
        'pickupId': pickup_id,
        'playerId': player_id,
        'pickupType': pickup['type'],
        'playerHealth': player['health'],
        'playerArmor': player['armor'],
        'playerAmmo': player['ammo'],
        'playerReserveAmmo': player['reserveAmmo'],
        'playerHasWeapon': player['hasWeapon'],
        'playerMedkits': player['medkits']
    }, broadcast=True)

@socketio.on('use_medkit')
def handle_use_medkit(data):
    player_id = request.sid
    if player_id not in players:
        return
    
    player = players[player_id]
    
    if not player['isAlive']:
        return
    
    if player['medkits'] <= 0:
        return
    
    if player['health'] >= 100:
        return
    
    # Use medkit
    player['medkits'] -= 1
    player['health'] = min(100, player['health'] + 50)
    
    emit('player_damaged', {
        'targetId': player_id,
        'health': player['health'],
        'armor': player['armor'],
        'shooterId': None,
        'isHealing': True
    })

@socketio.on('reload')
def handle_reload(data):
    player_id = request.sid
    if player_id not in players:
        return
    
    player = players[player_id]
    
    if not player['hasWeapon'] or player['reserveAmmo'] <= 0:
        return
    
    ammo_needed = MAGAZINE_SIZE - player['ammo']
    ammo_to_reload = min(ammo_needed, player['reserveAmmo'])
    
    player['ammo'] += ammo_to_reload
    player['reserveAmmo'] -= ammo_to_reload
    
    emit('ammo_updated', {
        'ammo': player['ammo'],
        'reserveAmmo': player['reserveAmmo']
    })

@socketio.on('toggle_door')
def handle_toggle_door(data):
    door_id = data['doorId']
    
    if door_id in doors:
        doors[door_id]['isOpen'] = not doors[door_id]['isOpen']
        
        emit('door_toggled', {
            'doorId': door_id,
            'isOpen': doors[door_id]['isOpen']
        }, broadcast=True)

def shrink_safe_zone():
    """Periodically shrink the safe zone"""
    global safe_zone
    
    while True:
        socketio.sleep(SHRINK_INTERVAL)
        
        if safe_zone['radius'] > 10:
            safe_zone['radius'] *= safe_zone['shrink_rate']
            
            # Slightly move center
            safe_zone['center']['x'] += random.uniform(-5, 5)
            safe_zone['center']['z'] += random.uniform(-5, 5)
            
            # Keep center within bounds
            max_offset = MAP_SIZE / 2 - safe_zone['radius']
            safe_zone['center']['x'] = max(-max_offset, min(max_offset, safe_zone['center']['x']))
            safe_zone['center']['z'] = max(-max_offset, min(max_offset, safe_zone['center']['z']))
            
            safe_zone['last_shrink'] = time.time()
            
            socketio.emit('safe_zone_update', {
                'radius': safe_zone['radius'],
                'center': safe_zone['center']
            })

# Start background task for safe zone shrinking
socketio.start_background_task(shrink_safe_zone)

if __name__ == '__main__':
    socketio.run(app, host='0.0.0.0', port=6660, debug=True)
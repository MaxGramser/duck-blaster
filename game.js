(function() {
'use strict';

// ── CONSTANTS & CONFIG ────────────────────────────────────────────────
var W = 1920;
var H = 1080;
var GRAVITY = 1400;
var TICK = 1000 / 60;
var CHUNK_W = 960;
var ARENA_INTERVAL = 8;
var COMBO_TIMEOUT = 2.0;
var GROUND_BASE = 820;
var PLATFORM_H = 24;

// ── CANVAS SETUP ──────────────────────────────────────────────────────
var canvas = document.getElementById('game');
var ctx = canvas.getContext('2d');

// ── STATE MACHINE ─────────────────────────────────────────────────────
var STATE = { TITLE: 0, PLAYING: 1, ARENA: 2, GAMEOVER: 3 };
var state = STATE.TITLE;

// ── TIMING ────────────────────────────────────────────────────────────
var lastTime = 0;
var accumulator = 0;
var gameTime = 0;

// ── INPUT ─────────────────────────────────────────────────────────────
var keys = {};
var prevShoot = false;
var prevJump = false;
var prevBomb = false;
var prevStart = false;

document.addEventListener('keydown', function(e) {
    keys[e.key] = true;
    e.preventDefault();
});
document.addEventListener('keyup', function(e) {
    keys[e.key] = false;
});

function justPressed(key, prev) {
    var cur = !!keys[key];
    var j = cur && !prev;
    return j;
}

// ── AUDIO (Web Audio API) ─────────────────────────────────────────────
var audioCtx = null;

function initAudio() {
    if (!audioCtx) {
        try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); }
        catch(e) {}
    }
}

function playTone(freq, dur, type, vol, freqEnd) {
    if (!audioCtx) return;
    var osc = audioCtx.createOscillator();
    var gain = audioCtx.createGain();
    osc.type = type || 'square';
    osc.frequency.setValueAtTime(freq, audioCtx.currentTime);
    if (freqEnd) osc.frequency.linearRampToValueAtTime(freqEnd, audioCtx.currentTime + dur);
    gain.gain.setValueAtTime(vol || 0.15, audioCtx.currentTime);
    gain.gain.linearRampToValueAtTime(0, audioCtx.currentTime + dur);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + dur);
}

function playNoise(dur, vol) {
    if (!audioCtx) return;
    var buf = audioCtx.createBuffer(1, audioCtx.sampleRate * dur | 0, audioCtx.sampleRate);
    var data = buf.getChannelData(0);
    for (var i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    var src = audioCtx.createBufferSource();
    var gain = audioCtx.createGain();
    src.buffer = buf;
    gain.gain.setValueAtTime(vol || 0.1, audioCtx.currentTime);
    gain.gain.linearRampToValueAtTime(0, audioCtx.currentTime + dur);
    src.connect(gain);
    gain.connect(audioCtx.destination);
    src.start();
}

var sfx = {
    shoot: function() { playTone(800, 0.04, 'square', 0.1); },
    shootSpread: function() { playTone(600, 0.05, 'sawtooth', 0.1); },
    shootLaser: function() { playTone(2000, 0.06, 'sine', 0.08, 1000); },
    shootBounce: function() { playTone(500, 0.05, 'triangle', 0.1); },
    shootRocket: function() { playTone(150, 0.08, 'square', 0.12); playNoise(0.06, 0.08); },
    hit: function() { playTone(1200, 0.02, 'square', 0.08); },
    enemyDeath: function() { playTone(800, 0.15, 'square', 0.1, 200); },
    playerHit: function() { playTone(200, 0.1, 'square', 0.15); playNoise(0.08, 0.1); },
    playerDeath: function() { playTone(600, 0.5, 'sawtooth', 0.15, 80); },
    jump: function() { playTone(300, 0.08, 'square', 0.08, 600); },
    powerUp: function() { playTone(400, 0.07, 'sine', 0.1); setTimeout(function(){playTone(600, 0.07, 'sine', 0.1);}, 70); setTimeout(function(){playTone(800, 0.1, 'sine', 0.12);}, 140); },
    coin: function() { playTone(988, 0.06, 'square', 0.08); setTimeout(function(){playTone(1319, 0.1, 'square', 0.08);}, 60); },
    stomp: function() { playTone(400, 0.06, 'square', 0.1, 800); },
    overheat: function() { playTone(200, 0.15, 'sawtooth', 0.08, 100); },
    bomb: function() { playNoise(0.3, 0.25); playTone(80, 0.3, 'sine', 0.2, 30); },
    arenaWarn: function() { playTone(800, 0.12, 'square', 0.12); setTimeout(function(){playTone(400, 0.12, 'square', 0.12);}, 150); setTimeout(function(){playTone(800, 0.12, 'square', 0.12);}, 300); },
    waveClear: function() { playTone(523, 0.1, 'sine', 0.12); setTimeout(function(){playTone(659, 0.1, 'sine', 0.12);}, 100); setTimeout(function(){playTone(784, 0.15, 'sine', 0.12);}, 200); },
    arenaClear: function() { playTone(523, 0.08, 'sine', 0.12); setTimeout(function(){playTone(659, 0.08, 'sine', 0.12);}, 80); setTimeout(function(){playTone(784, 0.08, 'sine', 0.12);}, 160); setTimeout(function(){playTone(1047, 0.2, 'sine', 0.15);}, 240); },
    bounce: function() { playTone(400, 0.04, 'triangle', 0.08, 600); }
};

// ── SPRITE CACHE ──────────────────────────────────────────────────────
var spriteCache = {};

function cacheSprite(name, w, h, drawFunc) {
    var c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    var g = c.getContext('2d');
    drawFunc(g, w, h);
    spriteCache[name] = c;
}

function drawCircle(g, x, y, r, color) {
    g.fillStyle = color;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
}

function drawEllipse(g, x, y, rx, ry, color) {
    g.fillStyle = color;
    g.beginPath();
    g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    g.fill();
}

function drawRect(g, x, y, w, h, color) {
    g.fillStyle = color;
    g.fillRect(x, y, w, h);
}

// ── BUILD ALL SPRITES ─────────────────────────────────────────────────
function buildSprites() {
    // Duck frames: walk0-3, jump, fall (right-facing, then flip for left)
    var duckW = 56, duckH = 56;
    for (var frame = 0; frame < 6; frame++) {
        (function(f) {
            cacheSprite('duck_r_' + f, duckW, duckH, function(g) {
                // Body
                drawEllipse(g, 28, 34, 16, 18, '#FFD700');
                // Head
                drawCircle(g, 32, 16, 12, '#FFD700');
                // Helmet
                g.fillStyle = '#2E7D32';
                g.beginPath();
                g.ellipse(32, 12, 13, 8, 0, Math.PI, 0);
                g.fill();
                // Helmet rim
                drawRect(g, 19, 11, 27, 3, '#1B5E20');
                // Eye
                drawCircle(g, 37, 14, 4, '#FFF');
                drawCircle(g, 38, 14, 2, '#000');
                // Beak
                g.fillStyle = '#FF6F00';
                g.beginPath();
                g.moveTo(44, 16);
                g.lineTo(54, 19);
                g.lineTo(44, 22);
                g.closePath();
                g.fill();
                // Gun arm
                drawRect(g, 40, 28, 14, 5, '#666');
                drawRect(g, 50, 26, 6, 4, '#888');
                // Legs (animated)
                if (f < 4) {
                    var legOff1 = Math.sin(f * Math.PI / 2) * 6;
                    var legOff2 = Math.sin((f + 2) * Math.PI / 2) * 6;
                    drawRect(g, 22 + legOff1, 48, 6, 8, '#FF8F00');
                    drawRect(g, 32 + legOff2, 48, 6, 8, '#FF8F00');
                } else if (f === 4) {
                    drawRect(g, 24, 46, 6, 6, '#FF8F00');
                    drawRect(g, 34, 46, 6, 6, '#FF8F00');
                } else {
                    drawRect(g, 18, 48, 6, 8, '#FF8F00');
                    drawRect(g, 36, 48, 6, 8, '#FF8F00');
                }
            });
            // Flip for left-facing
            cacheSprite('duck_l_' + f, duckW, duckH, function(g, w) {
                g.translate(w, 0);
                g.scale(-1, 1);
                g.drawImage(spriteCache['duck_r_' + f], 0, 0);
            });
        })(frame);
    }

    // Angry Mushroom
    cacheSprite('mushroom', 36, 44, function(g) {
        // Stem
        drawRect(g, 11, 22, 14, 22, '#D7CCC8');
        // Cap
        g.fillStyle = '#D32F2F';
        g.beginPath();
        g.arc(18, 22, 18, Math.PI, 0);
        g.fill();
        // White spots
        drawCircle(g, 10, 14, 4, '#FFF');
        drawCircle(g, 24, 10, 3, '#FFF');
        drawCircle(g, 18, 16, 3, '#FFF');
        // Angry eyes
        drawCircle(g, 13, 28, 3, '#FFF');
        drawCircle(g, 23, 28, 3, '#FFF');
        drawCircle(g, 14, 29, 1.5, '#000');
        drawCircle(g, 22, 29, 1.5, '#000');
        // Eyebrows
        g.strokeStyle = '#000';
        g.lineWidth = 2;
        g.beginPath(); g.moveTo(9, 24); g.lineTo(15, 26); g.stroke();
        g.beginPath(); g.moveTo(27, 24); g.lineTo(21, 26); g.stroke();
        // Feet
        drawRect(g, 8, 42, 8, 4, '#8D6E63');
        drawRect(g, 20, 42, 8, 4, '#8D6E63');
    });

    // Kamikaze Butterfly
    cacheSprite('butterfly', 40, 32, function(g) {
        // Wings
        g.fillStyle = '#AB47BC';
        g.beginPath();
        g.ellipse(10, 14, 10, 14, -0.3, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = '#FDD835';
        g.beginPath();
        g.ellipse(30, 14, 10, 14, 0.3, 0, Math.PI * 2);
        g.fill();
        // Wing details
        drawCircle(g, 8, 10, 4, '#CE93D8');
        drawCircle(g, 32, 10, 4, '#FFF176');
        // Body
        drawEllipse(g, 20, 16, 4, 10, '#333');
        // Eyes
        drawCircle(g, 17, 8, 3, '#FF1744');
        drawCircle(g, 23, 8, 3, '#FF1744');
        drawCircle(g, 17, 8, 1.5, '#FFF');
        drawCircle(g, 23, 8, 1.5, '#FFF');
        // Antennae
        g.strokeStyle = '#333';
        g.lineWidth = 1.5;
        g.beginPath(); g.moveTo(18, 6); g.lineTo(12, 0); g.stroke();
        g.beginPath(); g.moveTo(22, 6); g.lineTo(28, 0); g.stroke();
        drawCircle(g, 12, 0, 2, '#FF1744');
        drawCircle(g, 28, 0, 2, '#FF1744');
    });

    // Spitting Flower
    cacheSprite('flower', 40, 52, function(g) {
        // Stem
        drawRect(g, 17, 28, 6, 24, '#4CAF50');
        // Leaves
        g.fillStyle = '#66BB6A';
        g.beginPath();
        g.ellipse(14, 38, 8, 4, -0.5, 0, Math.PI * 2);
        g.fill();
        g.beginPath();
        g.ellipse(26, 42, 8, 4, 0.5, 0, Math.PI * 2);
        g.fill();
        // Petals
        var petalColors = ['#F44336', '#E91E63', '#FF5722', '#F44336', '#E91E63', '#FF5722'];
        for (var i = 0; i < 6; i++) {
            var angle = i * Math.PI / 3;
            g.fillStyle = petalColors[i];
            g.beginPath();
            g.ellipse(20 + Math.cos(angle) * 10, 16 + Math.sin(angle) * 10, 7, 5, angle, 0, Math.PI * 2);
            g.fill();
        }
        // Center
        drawCircle(g, 20, 16, 6, '#FFEB3B');
        // Eyes
        drawCircle(g, 17, 14, 2, '#000');
        drawCircle(g, 23, 14, 2, '#000');
        // Mouth
        g.strokeStyle = '#000';
        g.lineWidth = 1.5;
        g.beginPath();
        g.arc(20, 18, 3, 0, Math.PI);
        g.stroke();
    });

    // Rolling Hedgehog
    cacheSprite('hedgehog', 40, 40, function(g) {
        // Body
        drawCircle(g, 20, 20, 16, '#795548');
        // Spikes
        g.fillStyle = '#4E342E';
        for (var i = 0; i < 12; i++) {
            var a = i * Math.PI / 6 - Math.PI / 2;
            var cx = 20 + Math.cos(a) * 14;
            var cy = 20 + Math.sin(a) * 14;
            g.beginPath();
            g.moveTo(cx + Math.cos(a) * 8, cy + Math.sin(a) * 8);
            g.lineTo(cx + Math.cos(a + 0.4) * 2, cy + Math.sin(a + 0.4) * 2);
            g.lineTo(cx + Math.cos(a - 0.4) * 2, cy + Math.sin(a - 0.4) * 2);
            g.closePath();
            g.fill();
        }
        // Face
        drawCircle(g, 20, 22, 10, '#A1887F');
        // Eyes
        drawCircle(g, 16, 20, 3, '#000');
        drawCircle(g, 24, 20, 3, '#000');
        drawCircle(g, 17, 19, 1.5, '#FFF');
        drawCircle(g, 25, 19, 1.5, '#FFF');
        // Nose
        drawCircle(g, 20, 24, 2, '#333');
    });

    // Dive Bomber Bee
    cacheSprite('bee', 32, 28, function(g) {
        // Wings
        g.fillStyle = 'rgba(255,255,255,0.6)';
        g.beginPath();
        g.ellipse(10, 8, 8, 5, -0.3, 0, Math.PI * 2);
        g.fill();
        g.beginPath();
        g.ellipse(22, 8, 8, 5, 0.3, 0, Math.PI * 2);
        g.fill();
        // Body
        drawEllipse(g, 16, 16, 10, 8, '#FDD835');
        // Stripes
        drawRect(g, 8, 12, 16, 3, '#333');
        drawRect(g, 8, 18, 16, 3, '#333');
        // Eyes
        drawCircle(g, 12, 12, 3, '#FFF');
        drawCircle(g, 20, 12, 3, '#FFF');
        drawCircle(g, 13, 12, 1.5, '#000');
        drawCircle(g, 21, 12, 1.5, '#000');
        // Stinger
        g.fillStyle = '#333';
        g.beginPath();
        g.moveTo(16, 24);
        g.lineTo(14, 28);
        g.lineTo(18, 28);
        g.closePath();
        g.fill();
    });

    // Angry Acorn
    cacheSprite('acorn', 28, 32, function(g) {
        // Cap
        drawRect(g, 4, 0, 20, 10, '#5D4037');
        g.fillStyle = '#3E2723';
        g.beginPath();
        g.arc(14, 10, 12, Math.PI, 0);
        g.fill();
        // Stem
        drawRect(g, 12, 0, 4, 4, '#33691E');
        // Body
        g.fillStyle = '#8D6E63';
        g.beginPath();
        g.ellipse(14, 20, 11, 12, 0, 0, Math.PI * 2);
        g.fill();
        // Angry eyes
        drawCircle(g, 10, 18, 3, '#FFF');
        drawCircle(g, 18, 18, 3, '#FFF');
        drawCircle(g, 11, 19, 1.5, '#D32F2F');
        drawCircle(g, 17, 19, 1.5, '#D32F2F');
        // Angry mouth
        g.strokeStyle = '#3E2723';
        g.lineWidth = 2;
        g.beginPath();
        g.arc(14, 26, 4, Math.PI, 0);
        g.stroke();
    });

    // Giant Snail (mini-boss)
    cacheSprite('snail', 72, 60, function(g) {
        // Shell
        g.fillStyle = '#FF8F00';
        g.beginPath();
        g.arc(44, 30, 26, 0, Math.PI * 2);
        g.fill();
        // Shell spiral
        g.strokeStyle = '#E65100';
        g.lineWidth = 3;
        g.beginPath();
        g.arc(44, 30, 18, 0, Math.PI * 1.5);
        g.stroke();
        g.beginPath();
        g.arc(44, 30, 10, 0.5, Math.PI * 1.2);
        g.stroke();
        // Body
        drawEllipse(g, 24, 48, 24, 10, '#8BC34A');
        // Head
        drawCircle(g, 8, 36, 10, '#9CCC65');
        // Eye stalks
        g.strokeStyle = '#7CB342';
        g.lineWidth = 3;
        g.beginPath(); g.moveTo(4, 32); g.lineTo(0, 18); g.stroke();
        g.beginPath(); g.moveTo(12, 32); g.lineTo(16, 18); g.stroke();
        // Eyes
        drawCircle(g, 0, 16, 4, '#FFF');
        drawCircle(g, 16, 16, 4, '#FFF');
        drawCircle(g, 1, 16, 2, '#000');
        drawCircle(g, 17, 16, 2, '#000');
        // Drool
        g.fillStyle = '#C5E1A5';
        g.beginPath();
        g.ellipse(6, 44, 3, 5, 0, 0, Math.PI * 2);
        g.fill();
    });

    // Frog Knight (mini-boss)
    cacheSprite('frog', 56, 60, function(g) {
        // Body
        drawEllipse(g, 28, 38, 22, 18, '#4CAF50');
        // Head
        drawCircle(g, 28, 20, 18, '#66BB6A');
        // Eyes (on top)
        drawCircle(g, 18, 8, 8, '#A5D6A7');
        drawCircle(g, 38, 8, 8, '#A5D6A7');
        drawCircle(g, 18, 8, 5, '#FFF');
        drawCircle(g, 38, 8, 5, '#FFF');
        drawCircle(g, 19, 9, 3, '#000');
        drawCircle(g, 39, 9, 3, '#000');
        // Crown
        g.fillStyle = '#FFD700';
        g.beginPath();
        g.moveTo(22, 2);
        g.lineTo(24, -6);
        g.lineTo(28, 0);
        g.lineTo(32, -6);
        g.lineTo(34, 2);
        g.closePath();
        g.fill();
        // Mouth
        g.fillStyle = '#2E7D32';
        g.beginPath();
        g.ellipse(28, 28, 14, 6, 0, 0, Math.PI);
        g.fill();
        // Belly
        drawEllipse(g, 28, 40, 14, 12, '#A5D6A7');
        // Legs
        drawRect(g, 6, 48, 12, 12, '#388E3C');
        drawRect(g, 38, 48, 12, 12, '#388E3C');
        // Sword
        drawRect(g, 50, 20, 4, 30, '#9E9E9E');
        drawRect(g, 48, 18, 8, 4, '#795548');
        g.fillStyle = '#BDBDBD';
        g.beginPath();
        g.moveTo(50, 20);
        g.lineTo(52, 10);
        g.lineTo(54, 20);
        g.closePath();
        g.fill();
    });

    // Bullet sprites
    cacheSprite('bullet_normal', 8, 6, function(g) {
        drawEllipse(g, 4, 3, 4, 3, '#FFE0B2');
        drawCircle(g, 4, 3, 2, '#FFF');
    });
    cacheSprite('bullet_spread', 8, 6, function(g) {
        drawEllipse(g, 4, 3, 4, 3, '#FF9800');
        drawCircle(g, 4, 3, 2, '#FFE0B2');
    });
    cacheSprite('bullet_laser', 16, 3, function(g) {
        drawRect(g, 0, 0, 16, 3, '#00E5FF');
        drawRect(g, 2, 1, 12, 1, '#FFF');
    });
    cacheSprite('bullet_bounce', 12, 12, function(g) {
        drawCircle(g, 6, 6, 6, '#FFF9C4');
        drawCircle(g, 6, 6, 4, '#FFF');
        drawCircle(g, 4, 4, 2, '#FFEB3B');
    });
    cacheSprite('bullet_rocket', 16, 10, function(g) {
        drawEllipse(g, 8, 5, 8, 5, '#F44336');
        drawEllipse(g, 12, 5, 4, 3, '#FF8A80');
        g.fillStyle = '#FF6F00';
        g.beginPath();
        g.moveTo(0, 2);
        g.lineTo(-4, 5);
        g.lineTo(0, 8);
        g.closePath();
        g.fill();
    });
    cacheSprite('bullet_enemy', 8, 8, function(g) {
        drawCircle(g, 4, 4, 4, '#76FF03');
        drawCircle(g, 4, 4, 2, '#CCFF90');
    });

    // Power-up sprites
    var puColors = {
        spread: '#FF9800', laser: '#00E5FF', bounce: '#FFEB3B',
        rocket: '#F44336', shield: '#2196F3', health: '#4CAF50',
        bomb: '#9C27B0', speed: '#FFF'
    };
    var puLabels = {
        spread: 'S', laser: 'L', bounce: 'B',
        rocket: 'R', shield: '\u25C6', health: '+',
        bomb: '\u2605', speed: '!'
    };
    Object.keys(puColors).forEach(function(type) {
        cacheSprite('pu_' + type, 28, 28, function(g) {
            // Outer glow
            drawCircle(g, 14, 14, 14, puColors[type]);
            drawCircle(g, 14, 14, 11, '#FFF');
            drawCircle(g, 14, 14, 9, puColors[type]);
            // Label
            g.fillStyle = '#FFF';
            g.font = 'bold 14px monospace';
            g.textAlign = 'center';
            g.textBaseline = 'middle';
            g.fillText(puLabels[type], 14, 15);
        });
    });

    // Heart icon
    cacheSprite('heart_full', 24, 22, function(g) {
        g.fillStyle = '#F44336';
        g.beginPath();
        g.moveTo(12, 20);
        g.bezierCurveTo(0, 12, 0, 2, 6, 2);
        g.bezierCurveTo(9, 2, 12, 6, 12, 6);
        g.bezierCurveTo(12, 6, 15, 2, 18, 2);
        g.bezierCurveTo(24, 2, 24, 12, 12, 20);
        g.fill();
    });
    cacheSprite('heart_empty', 24, 22, function(g) {
        g.fillStyle = '#555';
        g.beginPath();
        g.moveTo(12, 20);
        g.bezierCurveTo(0, 12, 0, 2, 6, 2);
        g.bezierCurveTo(9, 2, 12, 6, 12, 6);
        g.bezierCurveTo(12, 6, 15, 2, 18, 2);
        g.bezierCurveTo(24, 2, 24, 12, 12, 20);
        g.fill();
    });

    // Bomb icon
    cacheSprite('bomb_icon', 20, 22, function(g) {
        drawCircle(g, 10, 14, 8, '#333');
        drawRect(g, 8, 2, 4, 8, '#666');
        g.strokeStyle = '#FF9800';
        g.lineWidth = 2;
        g.beginPath(); g.moveTo(10, 2); g.lineTo(14, -2); g.stroke();
        drawCircle(g, 14, -2, 3, '#FF5722');
    });

    // Coin sprite
    cacheSprite('coin', 18, 18, function(g) {
        drawCircle(g, 9, 9, 9, '#FFD700');
        drawCircle(g, 9, 9, 7, '#FFC107');
        drawCircle(g, 9, 9, 5, '#FFD700');
        g.fillStyle = '#FF8F00';
        g.font = 'bold 12px monospace';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText('$', 9, 10);
    });

    // Heat bar warning icon
    cacheSprite('heat_warn', 20, 20, function(g) {
        g.fillStyle = '#FF5722';
        g.beginPath();
        g.moveTo(10, 2);
        g.lineTo(19, 18);
        g.lineTo(1, 18);
        g.closePath();
        g.fill();
        g.fillStyle = '#FFF';
        g.font = 'bold 12px monospace';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText('!', 10, 13);
    });

    // Build parallax backgrounds
    buildBackgrounds();
}

// ── PARALLAX BACKGROUNDS ──────────────────────────────────────────────
var bgSky, bgHills, bgTrees;

function buildBackgrounds() {
    // Sky gradient
    bgSky = document.createElement('canvas');
    bgSky.width = W;
    bgSky.height = H;
    var sg = bgSky.getContext('2d');
    var grad = sg.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, '#87CEEB');
    grad.addColorStop(0.4, '#B3E5FC');
    grad.addColorStop(0.7, '#E1F5FE');
    grad.addColorStop(1, '#FFF8E1');
    sg.fillStyle = grad;
    sg.fillRect(0, 0, W, H);
    // Clouds
    sg.fillStyle = 'rgba(255,255,255,0.6)';
    for (var i = 0; i < 8; i++) {
        var cx = (i * 260 + 50) % W;
        var cy = 60 + (i * 37) % 200;
        sg.beginPath();
        sg.ellipse(cx, cy, 60 + (i % 3) * 20, 20 + (i % 2) * 10, 0, 0, Math.PI * 2);
        sg.fill();
        sg.beginPath();
        sg.ellipse(cx + 30, cy - 10, 40, 18, 0, 0, Math.PI * 2);
        sg.fill();
    }

    // Hills (wide, tileable)
    bgHills = document.createElement('canvas');
    bgHills.width = 3840;
    bgHills.height = H;
    var hg = bgHills.getContext('2d');
    hg.fillStyle = '#81C784';
    for (var i = 0; i < 12; i++) {
        hg.beginPath();
        hg.ellipse(i * 340 + 170, H - 100, 200, 160 + (i % 3) * 40, 0, Math.PI, 0);
        hg.fill();
    }
    hg.fillStyle = '#66BB6A';
    for (var i = 0; i < 10; i++) {
        hg.beginPath();
        hg.ellipse(i * 420 + 100, H - 80, 160, 120 + (i % 3) * 30, 0, Math.PI, 0);
        hg.fill();
    }

    // Trees
    bgTrees = document.createElement('canvas');
    bgTrees.width = 3840;
    bgTrees.height = H;
    var tg = bgTrees.getContext('2d');
    for (var i = 0; i < 20; i++) {
        var tx = i * 200 + 40 + (i * 67) % 80;
        var th = 100 + (i * 31) % 80;
        var ty = H - 200;
        // Trunk
        tg.fillStyle = '#5D4037';
        tg.fillRect(tx - 6, ty, 12, 60);
        // Canopy
        tg.fillStyle = i % 2 === 0 ? '#388E3C' : '#2E7D32';
        tg.beginPath();
        tg.ellipse(tx, ty - 10, 30 + (i % 3) * 10, th / 2, 0, 0, Math.PI * 2);
        tg.fill();
        tg.fillStyle = '#43A047';
        tg.beginPath();
        tg.ellipse(tx + 10, ty, 20, th / 3, 0, 0, Math.PI * 2);
        tg.fill();
    }
}

// ── OBJECT POOLS ──────────────────────────────────────────────────────
function createPool(size) {
    var pool = new Array(size);
    for (var i = 0; i < size; i++) {
        pool[i] = { active: false };
    }
    return pool;
}

function poolGet(pool) {
    for (var i = 0; i < pool.length; i++) {
        if (!pool[i].active) {
            pool[i].active = true;
            return pool[i];
        }
    }
    return null;
}

function poolClearAll(pool) {
    for (var i = 0; i < pool.length; i++) pool[i].active = false;
}

var bullets = createPool(80);
var enemyBullets = createPool(40);
var enemies = createPool(30);
var particles = createPool(120);
var powerUps = createPool(10);
var coins = createPool(60);

// ── CAMERA ────────────────────────────────────────────────────────────
var camera = { x: 0 };
var cameraLocked = false;

function updateCamera() {
    if (cameraLocked) return;
    var targetX = player.x - W / 3;
    if (targetX < 0) targetX = 0;
    camera.x += (targetX - camera.x) * 0.08;
}

// ── TERRAIN ───────────────────────────────────────────────────────────
var chunks = [];
var nextChunkX = 0;
var chunksGenerated = 0;

function generateChunk(worldX) {
    var chunk = {
        x: worldX,
        groundY: GROUND_BASE + Math.floor(Math.random() * 60 - 30),
        platforms: [],
        gaps: [],
        decorations: [],
        isArena: false,
        crate: null
    };

    var diff = getDiffLevel();
    var r = Math.random();

    // Gaps
    if (r < 0.25 + diff * 0.02) {
        var gapW = 100 + Math.floor(Math.random() * (40 + diff * 12));
        chunk.gaps.push({
            x: worldX + 200 + Math.floor(Math.random() * 400),
            w: Math.min(gapW, 280)
        });
    }

    // Platforms - max 200px above ground so jump can reach them
    if (r > 0.15) {
        var numPlats = 1 + Math.floor(Math.random() * 3);
        for (var i = 0; i < numPlats; i++) {
            // Stagger platforms: lower ones and higher ones reachable by jumping from lower
            var platHeight = 100 + Math.floor(Math.random() * 120); // 100-220px above ground
            if (i > 0 && numPlats > 1) platHeight = 60 + Math.floor(Math.random() * 100); // stepping stones
            chunk.platforms.push({
                x: worldX + 60 + Math.floor(Math.random() * 750),
                y: chunk.groundY - platHeight,
                w: 100 + Math.floor(Math.random() * 160)
            });
        }
    }

    // Decorations
    var numDeco = 2 + Math.floor(Math.random() * 4);
    for (var d = 0; d < numDeco; d++) {
        chunk.decorations.push({
            x: worldX + Math.floor(Math.random() * CHUNK_W),
            type: Math.floor(Math.random() * 4)
        });
    }

    // Crate (power-up source) - 20% chance
    if (Math.random() < 0.2) {
        chunk.crate = {
            x: worldX + 200 + Math.floor(Math.random() * 500),
            y: chunk.groundY - 40,
            w: 30, h: 30,
            hp: 2, alive: true
        };
    }

    // Spawn coins: on ground, on platforms, in arcs over gaps
    // Ground coins
    var numCoins = 2 + Math.floor(Math.random() * 4);
    for (var ci = 0; ci < numCoins; ci++) {
        var coinX = worldX + 50 + Math.floor(Math.random() * (CHUNK_W - 100));
        var coinY = chunk.groundY - 30;
        // Check it's not in a gap
        var inGap = false;
        for (var gi = 0; gi < chunk.gaps.length; gi++) {
            if (coinX > chunk.gaps[gi].x && coinX < chunk.gaps[gi].x + chunk.gaps[gi].w) inGap = true;
        }
        if (!inGap) {
            var co = poolGet(coins);
            if (co) { co.x = coinX; co.y = coinY; co.collected = false; co.bobOffset = Math.random() * 6.28; }
        }
    }
    // Platform coins (entice players to jump up)
    for (var pi = 0; pi < chunk.platforms.length; pi++) {
        var pl = chunk.platforms[pi];
        var npc = 1 + Math.floor(Math.random() * 3);
        for (var pci = 0; pci < npc; pci++) {
            var co = poolGet(coins);
            if (co) {
                co.x = pl.x + 20 + Math.floor(Math.random() * (pl.w - 40));
                co.y = pl.y - 30;
                co.collected = false;
                co.bobOffset = Math.random() * 6.28;
            }
        }
    }
    // Arc coins over gaps
    for (var gi = 0; gi < chunk.gaps.length; gi++) {
        var gap = chunk.gaps[gi];
        for (var ai = 0; ai < 3; ai++) {
            var co = poolGet(coins);
            if (co) {
                co.x = gap.x + gap.w * (ai + 1) / 4;
                co.y = chunk.groundY - 80 - Math.sin((ai + 1) / 4 * Math.PI) * 60;
                co.collected = false;
                co.bobOffset = ai;
            }
        }
    }

    chunksGenerated++;
    if (chunksGenerated > 0 && chunksGenerated % ARENA_INTERVAL === 0) {
        chunk.isArena = true;
    }

    chunks.push(chunk);
    nextChunkX += CHUNK_W;
}

function getGroundY(worldX) {
    for (var i = 0; i < chunks.length; i++) {
        var c = chunks[i];
        if (worldX >= c.x && worldX < c.x + CHUNK_W) {
            // Check gaps
            for (var g = 0; g < c.gaps.length; g++) {
                if (worldX >= c.gaps[g].x && worldX < c.gaps[g].x + c.gaps[g].w) {
                    return H + 200; // pit
                }
            }
            return c.groundY;
        }
    }
    return GROUND_BASE;
}

function getPlatformAt(worldX, worldY, objW, objH, vy) {
    for (var i = 0; i < chunks.length; i++) {
        var c = chunks[i];
        if (worldX + objW < c.x || worldX > c.x + CHUNK_W) continue;
        for (var p = 0; p < c.platforms.length; p++) {
            var pl = c.platforms[p];
            if (worldX + objW > pl.x && worldX < pl.x + pl.w &&
                worldY + objH >= pl.y && worldY + objH <= pl.y + PLATFORM_H + 10) {
                return pl.y;
            }
        }
    }
    return -1;
}

// ── PLAYER ────────────────────────────────────────────────────────────
var player = {
    x: 200, y: 600, vx: 0, vy: 0,
    w: 48, h: 52,
    hp: 3, maxHp: 3,
    speed: 380,
    jumpForce: -620,
    grounded: false,
    facing: 1,
    aimX: 1, aimY: 0,
    weapon: 'normal',
    shootTimer: 0,
    invincible: 0,
    animFrame: 0,
    animTimer: 0,
    bombCount: 3,
    shieldHits: 0,
    speedBoost: 0,
    alive: true,
    deathTimer: 0,
    // Mario-style additions
    jumpHeld: false,       // is jump button being held?
    jumpTime: 0,           // how long jump has been held
    accelX: 0,             // smooth horizontal acceleration
    heat: 0,               // weapon overheat (0-100)
    overheated: false,     // gun jammed from overheat
    coins: 0,              // collected coins
    stompBounce: false     // just stomped an enemy
};

var weaponData = {
    normal:  { rate: 0.18, speed: 900, damage: 1, sprite: 'bullet_normal' },
    spread:  { rate: 0.20, speed: 800, damage: 1, sprite: 'bullet_spread' },
    laser:   { rate: 0.08, speed: 1400, damage: 0.5, sprite: 'bullet_laser' },
    bounce:  { rate: 0.18, speed: 700, damage: 1.5, sprite: 'bullet_bounce' },
    rocket:  { rate: 0.45, speed: 600, damage: 4, sprite: 'bullet_rocket' }
};

function resetPlayer() {
    player.x = camera.x + 200;
    player.y = 600;
    player.vx = 0;
    player.vy = 0;
    player.hp = 3;
    player.maxHp = 3;
    player.grounded = false;
    player.facing = 1;
    player.aimX = 1;
    player.aimY = 0;
    player.weapon = 'normal';
    player.shootTimer = 0;
    player.invincible = 0;
    player.animFrame = 0;
    player.animTimer = 0;
    player.bombCount = 3;
    player.shieldHits = 0;
    player.speedBoost = 0;
    player.alive = true;
    player.jumpHeld = false;
    player.jumpTime = 0;
    player.accelX = 0;
    player.heat = 0;
    player.overheated = false;
    player.coins = 0;
    player.stompBounce = false;
    player.deathTimer = 0;
}

// ── DIFFICULTY ─────────────────────────────────────────────────────────
function getDiffLevel() {
    return Math.min(10, 1 + Math.floor(camera.x / 5000));
}

function enemySpawnRate() {
    return Math.max(0.5, 2.0 - (getDiffLevel() - 1) * 0.17);
}

function enemyHpMult() {
    return 1 + (getDiffLevel() - 1) * 0.15;
}

function enemySpdMult() {
    return 1 + (getDiffLevel() - 1) * 0.08;
}

// ── SCORING ───────────────────────────────────────────────────────────
var score = 0;
var combo = 0;
var comboTimer = 0;
var comboPopText = '';
var comboPopTimer = 0;
var distScore = 0;
var lastCameraX = 0;
var playerName = '';
var arcadeScores = [];
var arcadeScoresLoading = false;

function addScore(base) {
    var mult = 1 + combo * 0.1;
    if (mult > 2) mult = 2;
    var pts = Math.floor(base * mult);
    score += pts;
    combo++;
    comboTimer = COMBO_TIMEOUT;
    if (combo > 1) {
        comboPopText = 'x' + combo + ' ' + pts;
        comboPopTimer = 0.8;
    }
}

// ── ARENA ─────────────────────────────────────────────────────────────
var arena = {
    active: false,
    x: 0,
    w: 1400,
    wave: 0,
    totalWaves: 3,
    enemiesRemaining: 0,
    spawnQueue: [],
    spawnTimer: 0,
    clearTimer: 0,
    warningTimer: 0,
    completeTimer: 0,
    startX: 0
};

function startArena(chunkX) {
    arena.active = true;
    // Center arena on the current camera view so player can't walk off screen
    arena.x = Math.round(camera.x + 60);
    arena.w = W - 120; // fit within visible screen with small margin
    arena.startX = camera.x;
    arena.wave = 0;
    arena.totalWaves = Math.min(5, 3 + Math.floor((getDiffLevel() - 1) / 3));
    arena.enemiesRemaining = 0;
    arena.clearTimer = 0;
    arena.warningTimer = 1.5;
    arena.completeTimer = 0;
    cameraLocked = true;
    sfx.arenaWarn();
}

function getWaveEnemies(waveNum) {
    var diff = getDiffLevel();
    var count = 4 + waveNum * 2 + Math.floor(diff / 2);
    var types = ['mushroom'];
    if (diff >= 2) types.push('butterfly');
    if (diff >= 3) types.push('flower');
    if (diff >= 3) types.push('hedgehog');
    if (diff >= 4) types.push('bee');
    if (diff >= 5) types.push('acorn');

    var queue = [];
    for (var i = 0; i < count; i++) {
        queue.push(types[Math.floor(Math.random() * types.length)]);
    }
    // Last wave gets a mini-boss
    if (waveNum === arena.totalWaves - 1) {
        queue.push(Math.random() < 0.5 ? 'snail' : 'frog');
    }
    return queue;
}

function startWave() {
    arena.wave++;
    arena.spawnQueue = getWaveEnemies(arena.wave - 1);
    arena.enemiesRemaining = arena.spawnQueue.length;
    arena.spawnTimer = 0.5;
    arena.clearTimer = 0;
}

// ── ENEMY SPAWNING ────────────────────────────────────────────────────
var enemySpawnTimer = 2.0;

var enemyDefs = {
    mushroom:  { w: 36, h: 44, hp: 2, speed: 80,  score: 100, ground: true },
    butterfly: { w: 40, h: 32, hp: 1, speed: 200, score: 150, ground: false },
    flower:    { w: 40, h: 52, hp: 3, speed: 0,   score: 200, ground: true },
    hedgehog:  { w: 40, h: 40, hp: 4, speed: 250, score: 250, ground: true },
    bee:       { w: 32, h: 28, hp: 1, speed: 120, score: 175, ground: false },
    acorn:     { w: 28, h: 32, hp: 1, speed: 150, score: 125, ground: false },
    snail:     { w: 72, h: 60, hp: 15, speed: 40, score: 500, ground: true },
    frog:      { w: 56, h: 60, hp: 12, speed: 120, score: 600, ground: true }
};

function spawnEnemy(type, x, y) {
    var e = poolGet(enemies);
    if (!e) return;
    var def = enemyDefs[type];
    e.type = type;
    e.x = x;
    e.y = y !== undefined ? y : (def.ground ? getGroundY(x) - def.h : 100 + Math.random() * 300);
    e.vx = 0;
    e.vy = 0;
    e.w = def.w;
    e.h = def.h;
    e.hp = Math.ceil(def.hp * enemyHpMult());
    e.maxHp = e.hp;
    e.speed = def.speed * enemySpdMult();
    e.scoreValue = def.score;
    e.animTimer = 0;
    e.shootTimer = 1 + Math.random() * 2;
    e.state = 0;
    e.baseY = e.y;
    e.bounceCount = 0;
}

function spawnOverworldEnemy() {
    var diff = getDiffLevel();
    var types = ['mushroom'];
    if (diff >= 2) types.push('butterfly');
    if (diff >= 3) types.push('hedgehog');
    if (diff >= 4) types.push('bee');
    if (diff >= 5) types.push('acorn');
    var type = types[Math.floor(Math.random() * types.length)];
    var x = camera.x + W + 50;
    spawnEnemy(type, x);
}

// ── UPDATE FUNCTIONS ──────────────────────────────────────────────────

function updatePlayer(dt) {
    if (!player.alive) {
        player.deathTimer -= dt;
        if (player.deathTimer <= 0) onGameOver();
        return;
    }

    // ── MARIO-STYLE MOMENTUM MOVEMENT ──
    var spd = player.speed * (player.speedBoost > 0 ? 1.5 : 1);
    var accel = 1800;  // how fast we reach top speed
    var decel = 1200;  // how fast we slow down (friction)
    var airControl = 0.6; // less control in air

    var inputX = 0;
    if (keys['ArrowLeft']) { inputX = -1; player.facing = -1; }
    else if (keys['ArrowRight']) { inputX = 1; player.facing = 1; }

    if (inputX !== 0) {
        var a = accel * (player.grounded ? 1 : airControl);
        player.accelX += inputX * a * dt;
        // Clamp to max speed
        if (player.accelX > spd) player.accelX = spd;
        if (player.accelX < -spd) player.accelX = -spd;
    } else {
        // Friction / deceleration
        if (player.accelX > 0) {
            player.accelX -= decel * dt;
            if (player.accelX < 0) player.accelX = 0;
        } else if (player.accelX < 0) {
            player.accelX += decel * dt;
            if (player.accelX > 0) player.accelX = 0;
        }
    }
    player.vx = player.accelX;

    // ── AIM DIRECTION ──
    player.aimX = player.facing;
    player.aimY = 0;
    if (keys['ArrowUp']) {
        if (Math.abs(player.vx) < 50) {
            player.aimX = 0;
            player.aimY = -1;
        } else {
            player.aimY = -1;
        }
    } else if (keys['ArrowDown'] && !player.grounded) {
        player.aimY = 1;
    }

    // ── MARIO-STYLE VARIABLE JUMP ──
    var jumpNow = justPressed('b', prevJump);
    prevJump = !!keys['b'];

    if (jumpNow && player.grounded) {
        player.vy = player.jumpForce;
        player.grounded = false;
        player.jumpHeld = true;
        player.jumpTime = 0;
        sfx.jump();
    }

    // Hold jump for higher jump (Mario feel)
    if (player.jumpHeld && keys['b'] && player.jumpTime < 0.25) {
        player.jumpTime += dt;
        player.vy += -380 * dt; // extra upward boost while holding
    }
    if (!keys['b']) {
        player.jumpHeld = false;
        // Cut jump short if released early (snappy Mario feel)
        if (player.vy < -200) player.vy *= 0.5;
    }

    // ── GRAVITY (heavier when falling for snappy Mario feel) ──
    var grav = GRAVITY;
    if (player.vy > 0) grav *= 1.4; // fall faster than rise
    player.vy += grav * dt;
    // Terminal velocity
    if (player.vy > 900) player.vy = 900;

    // ── APPLY VELOCITY ──
    player.x += player.vx * dt;
    player.y += player.vy * dt;

    // Arena boundaries
    if (arena.active) {
        if (player.x < arena.x) { player.x = arena.x; player.accelX = 0; }
        if (player.x + player.w > arena.x + arena.w) { player.x = arena.x + arena.w - player.w; player.accelX = 0; }
    }

    // ── GROUND COLLISION ──
    var groundY = getGroundY(player.x + player.w / 2);
    if (player.y + player.h >= groundY) {
        player.y = groundY - player.h;
        player.vy = 0;
        player.grounded = true;
        player.jumpHeld = false;
    } else {
        // Platform collision (only when falling)
        if (player.vy > 0) {
            var platY = getPlatformAt(player.x, player.y, player.w, player.h);
            if (platY > 0) {
                player.y = platY - player.h;
                player.vy = 0;
                player.grounded = true;
                player.jumpHeld = false;
            } else {
                player.grounded = false;
            }
        } else {
            player.grounded = false;
        }
    }

    // Pit death
    if (player.y > H + 100) {
        damagePlayer(player.hp);
    }

    // ── SHOOTING WITH OVERHEAT ──
    player.shootTimer -= dt;
    var shootNow = !!keys[' '];

    // Cool down heat
    if (!shootNow) {
        player.heat -= 40 * dt; // cools when not shooting
    } else {
        player.heat -= 15 * dt; // slow cool even while shooting
    }
    if (player.heat < 0) player.heat = 0;
    if (player.heat >= 100) player.overheated = true;
    if (player.overheated && player.heat < 20) player.overheated = false;

    if (shootNow && player.shootTimer <= 0 && !player.overheated) {
        player.shootTimer = weaponData[player.weapon].rate;
        fireBullet();
        // Add heat depending on weapon
        var heatAmounts = { normal: 6, spread: 10, laser: 4, bounce: 8, rocket: 20 };
        player.heat += heatAmounts[player.weapon] || 6;
        if (player.heat > 100) player.heat = 100;
    }

    // ── BOMB ──
    var bombNow = justPressed('x', prevBomb);
    prevBomb = !!keys['x'];
    if (bombNow && player.bombCount > 0) {
        activateBomb();
    }

    // ── TIMERS ──
    if (player.invincible > 0) player.invincible -= dt;
    if (player.speedBoost > 0) player.speedBoost -= dt;
    if (comboTimer > 0) {
        comboTimer -= dt;
        if (comboTimer <= 0) combo = 0;
    }
    if (comboPopTimer > 0) comboPopTimer -= dt;

    // ── ANIMATION ──
    if (player.grounded && Math.abs(player.vx) > 30) {
        player.animTimer += dt;
        var animSpd = Math.abs(player.vx) > 200 ? 0.07 : 0.12; // faster legs at speed
        if (player.animTimer > animSpd) {
            player.animTimer = 0;
            player.animFrame = (player.animFrame + 1) % 4;
        }
    } else if (!player.grounded) {
        player.animFrame = player.vy < 0 ? 4 : 5;
    } else {
        player.animFrame = 0;
    }

    // ── FOOTSTEP PARTICLES while running ──
    if (player.grounded && Math.abs(player.vx) > 200) {
        if (Math.random() < 0.3) {
            spawnParticleBurst(player.x + player.w / 2, player.y + player.h, 1, '#8D6E63');
        }
    }
}

function damagePlayer(amount) {
    if (!player.alive || player.invincible > 0) return;
    if (player.shieldHits > 0) {
        player.shieldHits--;
        player.invincible = 0.5;
        spawnParticleBurst(player.x + player.w / 2, player.y + player.h / 2, 5, '#2196F3');
        return;
    }
    player.hp -= amount;
    player.invincible = 1.5;
    sfx.playerHit();
    spawnParticleBurst(player.x + player.w / 2, player.y + player.h / 2, 8, '#FF5252');
    if (player.hp <= 0) {
        player.alive = false;
        player.deathTimer = 2.0;
        sfx.playerDeath();
        // Feather burst
        spawnParticleBurst(player.x + player.w / 2, player.y + player.h / 2, 15, '#FFD700');
        spawnParticleBurst(player.x + player.w / 2, player.y + player.h / 2, 10, '#FFF');
    }
}

function fireBullet() {
    var wd = weaponData[player.weapon];
    var bx = player.x + (player.facing > 0 ? player.w : 0);
    var by = player.y + 26;

    if (player.weapon === 'spread') {
        for (var a = -1; a <= 1; a++) {
            var b = poolGet(bullets);
            if (!b) continue;
            var angle = Math.atan2(player.aimY, player.aimX) + a * 0.25;
            b.x = bx; b.y = by;
            b.vx = Math.cos(angle) * wd.speed;
            b.vy = Math.sin(angle) * wd.speed;
            b.damage = wd.damage;
            b.type = 'spread';
            b.life = 2;
            b.bounces = 0;
        }
        sfx.shootSpread();
    } else {
        var b = poolGet(bullets);
        if (!b) return;
        var angle = Math.atan2(player.aimY, player.aimX);
        b.x = bx; b.y = by;
        b.vx = Math.cos(angle) * wd.speed;
        b.vy = Math.sin(angle) * wd.speed;
        b.damage = wd.damage;
        b.type = player.weapon;
        b.life = player.weapon === 'rocket' ? 3 : 2;
        b.bounces = player.weapon === 'bounce' ? 3 : 0;

        if (player.weapon === 'laser') sfx.shootLaser();
        else if (player.weapon === 'bounce') sfx.shootBounce();
        else if (player.weapon === 'rocket') sfx.shootRocket();
        else sfx.shoot();
    }
}

function activateBomb() {
    player.bombCount--;
    sfx.bomb();
    screenFlash = 0.15;

    // Damage all enemies
    for (var i = 0; i < enemies.length; i++) {
        if (enemies[i].active) {
            enemies[i].hp -= 10;
        }
    }
    // Clear enemy bullets
    poolClearAll(enemyBullets);
    // Big particle burst
    spawnParticleBurst(player.x + player.w / 2, player.y, 30, '#FF9800');
    spawnParticleBurst(player.x + player.w / 2, player.y, 20, '#FF5722');
    spawnParticleBurst(player.x + player.w / 2, player.y, 15, '#FFF');
}

var screenFlash = 0;
var screenShake = 0;

function updateBullets(dt) {
    for (var i = 0; i < bullets.length; i++) {
        var b = bullets[i];
        if (!b.active) continue;
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        b.life -= dt;

        // Bounce off ground
        if (b.bounces > 0) {
            var gy = getGroundY(b.x);
            if (b.y > gy - 6) {
                b.y = gy - 6;
                b.vy = -Math.abs(b.vy) * 0.8;
                b.bounces--;
                sfx.bounce();
                if (b.bounces <= 0) { b.active = false; continue; }
            }
        }

        // Rocket explosion on impact handled in collision
        if (b.life <= 0 || b.x < camera.x - 50 || b.x > camera.x + W + 50 || b.y < -50 || b.y > H + 50) {
            b.active = false;
        }
    }
}

function updateEnemyBullets(dt) {
    for (var i = 0; i < enemyBullets.length; i++) {
        var b = enemyBullets[i];
        if (!b.active) continue;
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        b.life -= dt;
        if (b.life <= 0 || b.x < camera.x - 50 || b.x > camera.x + W + 50 || b.y < -50 || b.y > H + 50) {
            b.active = false;
        }
    }
}

function updateEnemies(dt) {
    for (var i = 0; i < enemies.length; i++) {
        var e = enemies[i];
        if (!e.active) continue;

        // Off-screen cleanup
        if (e.x < camera.x - 300 || e.x > camera.x + W + 300) {
            if (!arena.active) { e.active = false; continue; }
        }

        e.animTimer += dt;
        e.shootTimer -= dt;

        switch (e.type) {
            case 'mushroom':
                // Walk toward player
                e.vx = (player.x > e.x ? 1 : -1) * e.speed;
                e.x += e.vx * dt;
                // Gravity + ground
                e.vy += GRAVITY * dt;
                e.y += e.vy * dt;
                var gy = getGroundY(e.x + e.w / 2);
                if (e.y + e.h > gy) { e.y = gy - e.h; e.vy = 0; }
                break;

            case 'butterfly':
                // Sine wave flight toward player
                e.x -= e.speed * dt;
                e.y = e.baseY + Math.sin(e.animTimer * 3) * 60;
                // Dive when close
                if (Math.abs(player.x - e.x) < 250 && e.state === 0) {
                    e.state = 1;
                    e.vy = 300;
                    e.vx = (player.x > e.x ? 1 : -1) * 200;
                }
                if (e.state === 1) {
                    e.x += e.vx * dt;
                    e.y += e.vy * dt;
                }
                break;

            case 'flower':
                // Stationary, shoot pollen
                if (e.shootTimer <= 0 && player.alive) {
                    e.shootTimer = 2.0 - getDiffLevel() * 0.1;
                    var eb = poolGet(enemyBullets);
                    if (eb) {
                        var dx = player.x - e.x;
                        var dy = player.y - e.y;
                        var dist = Math.sqrt(dx * dx + dy * dy) || 1;
                        eb.x = e.x + e.w / 2;
                        eb.y = e.y;
                        eb.vx = (dx / dist) * 200;
                        eb.vy = (dy / dist) * 200;
                        eb.life = 4;
                        eb.damage = 1;
                    }
                }
                break;

            case 'hedgehog':
                // Roll along ground
                if (e.state === 0) {
                    e.vx = (player.x > e.x ? 1 : -1) * e.speed;
                    e.x += e.vx * dt;
                    e.vy += GRAVITY * dt;
                    e.y += e.vy * dt;
                    var gy = getGroundY(e.x + e.w / 2);
                    if (e.y + e.h > gy) { e.y = gy - e.h; e.vy = 0; }
                }
                break;

            case 'bee':
                // Fly high, drop stingers
                e.x -= e.speed * 0.5 * dt;
                e.y = 100 + Math.sin(e.animTimer * 2) * 50;
                if (e.shootTimer <= 0 && Math.abs(e.x - player.x) < 200) {
                    e.shootTimer = 1.5;
                    var eb = poolGet(enemyBullets);
                    if (eb) {
                        eb.x = e.x + e.w / 2;
                        eb.y = e.y + e.h;
                        eb.vx = 0;
                        eb.vy = 350;
                        eb.life = 3;
                        eb.damage = 1;
                    }
                }
                break;

            case 'acorn':
                // Fall, bounce, explode
                e.vy += GRAVITY * 0.7 * dt;
                e.y += e.vy * dt;
                var gy = getGroundY(e.x + e.w / 2);
                if (e.y + e.h > gy) {
                    e.y = gy - e.h;
                    e.vy = -350 + e.bounceCount * 100;
                    e.bounceCount++;
                    if (e.bounceCount >= 3) {
                        // Explode
                        spawnParticleBurst(e.x + e.w / 2, e.y + e.h / 2, 8, '#FF5722');
                        // Damage player if close
                        if (Math.abs(player.x - e.x) < 80 && Math.abs(player.y - e.y) < 80) {
                            damagePlayer(1);
                        }
                        e.active = false;
                        if (arena.active) arena.enemiesRemaining--;
                        continue;
                    }
                }
                break;

            case 'snail':
                // Slow tank, slime trail
                e.vx = (player.x > e.x ? 1 : -1) * e.speed;
                e.x += e.vx * dt;
                e.vy += GRAVITY * dt;
                e.y += e.vy * dt;
                var gy = getGroundY(e.x + e.w / 2);
                if (e.y + e.h > gy) { e.y = gy - e.h; e.vy = 0; }
                // Shoot slime
                if (e.shootTimer <= 0 && player.alive) {
                    e.shootTimer = 2.5;
                    for (var s = 0; s < 3; s++) {
                        var eb = poolGet(enemyBullets);
                        if (eb) {
                            var angle = Math.atan2(player.y - e.y, player.x - e.x) + (s - 1) * 0.3;
                            eb.x = e.x + e.w / 2;
                            eb.y = e.y + e.h / 2;
                            eb.vx = Math.cos(angle) * 180;
                            eb.vy = Math.sin(angle) * 180;
                            eb.life = 3;
                            eb.damage = 1;
                        }
                    }
                }
                break;

            case 'frog':
                // Jump toward player
                if (e.state === 0 && e.grounded !== false) {
                    e.state = 1;
                    e.vy = -500;
                    e.vx = (player.x > e.x ? 1 : -1) * e.speed;
                }
                if (e.state === 1) {
                    e.x += e.vx * dt;
                    e.vy += GRAVITY * dt;
                    e.y += e.vy * dt;
                    var gy = getGroundY(e.x + e.w / 2);
                    if (e.y + e.h > gy) {
                        e.y = gy - e.h;
                        e.vy = 0;
                        e.vx = 0;
                        e.state = 2;
                        e.shootTimer = 0.5;
                    }
                }
                if (e.state === 2) {
                    // Pause then jump again
                    if (e.shootTimer <= 0) {
                        e.state = 0;
                        e.grounded = true;
                        // Tongue attack if close
                        if (Math.abs(player.x - e.x) < 150) {
                            var eb = poolGet(enemyBullets);
                            if (eb) {
                                eb.x = e.x + (player.x > e.x ? e.w : 0);
                                eb.y = e.y + 20;
                                eb.vx = (player.x > e.x ? 1 : -1) * 600;
                                eb.vy = 0;
                                eb.life = 0.3;
                                eb.damage = 1;
                            }
                        }
                    }
                }
                break;
        }

        // Clamp enemies inside arena during arena mode
        if (arena.active) {
            if (e.x < arena.x) e.x = arena.x;
            if (e.x + e.w > arena.x + arena.w) e.x = arena.x + arena.w - e.w;
        }

        // Death check
        if (e.hp <= 0) {
            e.active = false;
            addScore(e.scoreValue);
            sfx.enemyDeath();
            spawnParticleBurst(e.x + e.w / 2, e.y + e.h / 2, 10, getEnemyColor(e.type));
            if (arena.active) arena.enemiesRemaining--;
            // Power-up drop
            if (Math.random() < 0.15) {
                spawnPowerUp(e.x + e.w / 2, e.y);
            }
        }
    }
}

function getEnemyColor(type) {
    var colors = {
        mushroom: '#D32F2F', butterfly: '#AB47BC', flower: '#F44336',
        hedgehog: '#795548', bee: '#FDD835', acorn: '#8D6E63',
        snail: '#FF8F00', frog: '#4CAF50'
    };
    return colors[type] || '#FFF';
}

function updateParticles(dt) {
    for (var i = 0; i < particles.length; i++) {
        var p = particles[i];
        if (!p.active) continue;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vy += 400 * dt; // particle gravity
        p.life -= dt;
        if (p.life <= 0) p.active = false;
    }
}

function spawnParticleBurst(x, y, count, color) {
    for (var i = 0; i < count; i++) {
        var p = poolGet(particles);
        if (!p) return;
        var angle = Math.random() * Math.PI * 2;
        var speed = 100 + Math.random() * 300;
        p.x = x;
        p.y = y;
        p.vx = Math.cos(angle) * speed;
        p.vy = Math.sin(angle) * speed - 150;
        p.life = 0.3 + Math.random() * 0.5;
        p.maxLife = p.life;
        p.color = color;
        p.size = 2 + Math.random() * 4;
    }
}

function updatePowerUps(dt) {
    for (var i = 0; i < powerUps.length; i++) {
        var pu = powerUps[i];
        if (!pu.active) continue;
        pu.y += 60 * dt;
        pu.life -= dt;

        // Ground stop
        var gy = getGroundY(pu.x);
        if (pu.y + 14 > gy) pu.y = gy - 14;

        if (pu.life <= 0) { pu.active = false; continue; }

        // Collect check
        if (player.alive &&
            pu.x - 14 < player.x + player.w && pu.x + 14 > player.x &&
            pu.y - 14 < player.y + player.h && pu.y + 14 > player.y) {
            collectPowerUp(pu);
            pu.active = false;
        }
    }
}

function spawnPowerUp(x, y) {
    var pu = poolGet(powerUps);
    if (!pu) return;
    var types = ['spread', 'laser', 'bounce', 'rocket', 'shield', 'health', 'bomb', 'speed'];
    pu.x = x;
    pu.y = y;
    pu.type = types[Math.floor(Math.random() * types.length)];
    pu.life = 6;
}

function collectPowerUp(pu) {
    sfx.powerUp();
    score += 50;
    spawnParticleBurst(pu.x, pu.y, 8, getPuColor(pu.type));

    switch (pu.type) {
        case 'spread': case 'laser': case 'bounce': case 'rocket':
            player.weapon = pu.type;
            break;
        case 'shield':
            player.shieldHits = 3;
            break;
        case 'health':
            if (player.hp < player.maxHp) player.hp++;
            break;
        case 'bomb':
            player.bombCount = Math.min(player.bombCount + 2, 9);
            break;
        case 'speed':
            player.speedBoost = 8;
            break;
    }
}

function getPuColor(type) {
    var c = { spread: '#FF9800', laser: '#00E5FF', bounce: '#FFEB3B', rocket: '#F44336', shield: '#2196F3', health: '#4CAF50', bomb: '#9C27B0', speed: '#FFF' };
    return c[type] || '#FFF';
}

// ── COIN UPDATE ───────────────────────────────────────────────────────
function updateCoins(dt) {
    for (var i = 0; i < coins.length; i++) {
        var c = coins[i];
        if (!c.active || c.collected) continue;

        // Off-screen cleanup
        if (c.x < camera.x - 200) { c.active = false; continue; }

        // Collect check
        if (player.alive &&
            c.x - 9 < player.x + player.w && c.x + 9 > player.x &&
            c.y - 9 < player.y + player.h && c.y + 9 > player.y) {
            c.collected = true;
            c.active = false;
            player.coins++;
            score += 10;
            sfx.coin();
            spawnParticleBurst(c.x, c.y, 4, '#FFD700');
            // Every 20 coins = extra HP
            if (player.coins % 20 === 0) {
                if (player.hp < player.maxHp) player.hp++;
                spawnParticleBurst(player.x + player.w / 2, player.y, 8, '#4CAF50');
            }
        }
    }
}

// ── COLLISION DETECTION ───────────────────────────────────────────────
function aabb(ax, ay, aw, ah, bx, by, bw, bh) {
    return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
}

function checkCollisions() {
    // Player bullets vs enemies
    for (var i = 0; i < bullets.length; i++) {
        var b = bullets[i];
        if (!b.active) continue;
        for (var j = 0; j < enemies.length; j++) {
            var e = enemies[j];
            if (!e.active) continue;
            if (aabb(b.x - 4, b.y - 4, 8, 8, e.x, e.y, e.w, e.h)) {
                e.hp -= b.damage;
                sfx.hit();
                spawnParticleBurst(b.x, b.y, 3, '#FFF');

                if (b.type === 'rocket') {
                    // Splash damage
                    spawnParticleBurst(b.x, b.y, 12, '#FF5722');
                    spawnParticleBurst(b.x, b.y, 8, '#FF9800');
                    screenShake = 0.15;
                    for (var k = 0; k < enemies.length; k++) {
                        if (enemies[k].active && k !== j) {
                            var dx = enemies[k].x + enemies[k].w / 2 - b.x;
                            var dy = enemies[k].y + enemies[k].h / 2 - b.y;
                            if (dx * dx + dy * dy < 80 * 80) {
                                enemies[k].hp -= 2;
                            }
                        }
                    }
                }
                b.active = false;
                break;
            }
        }
    }

    // Player bullets vs crates
    for (var i = 0; i < bullets.length; i++) {
        var b = bullets[i];
        if (!b.active) continue;
        for (var c = 0; c < chunks.length; c++) {
            var cr = chunks[c].crate;
            if (!cr || !cr.alive) continue;
            if (aabb(b.x - 4, b.y - 4, 8, 8, cr.x, cr.y, cr.w, cr.h)) {
                cr.hp -= b.damage;
                b.active = false;
                if (cr.hp <= 0) {
                    cr.alive = false;
                    spawnPowerUp(cr.x + cr.w / 2, cr.y);
                    spawnParticleBurst(cr.x + cr.w / 2, cr.y + cr.h / 2, 8, '#8D6E63');
                }
                break;
            }
        }
    }

    // Enemy bullets vs player
    if (player.alive) {
        for (var i = 0; i < enemyBullets.length; i++) {
            var eb = enemyBullets[i];
            if (!eb.active) continue;
            if (aabb(eb.x - 4, eb.y - 4, 8, 8, player.x, player.y, player.w, player.h)) {
                damagePlayer(eb.damage || 1);
                eb.active = false;
            }
        }
    }

    // Enemies vs player (contact damage + STOMP MECHANIC)
    if (player.alive) {
        for (var i = 0; i < enemies.length; i++) {
            var e = enemies[i];
            if (!e.active) continue;
            if (aabb(player.x, player.y, player.w, player.h, e.x, e.y, e.w, e.h)) {
                // Mario-style stomp: if player is falling and hitting top half of enemy
                var playerBottom = player.y + player.h;
                var enemyMid = e.y + e.h * 0.4;
                if (player.vy > 50 && playerBottom < enemyMid + 10) {
                    // STOMP! Kill or damage enemy
                    e.hp -= 3;
                    sfx.stomp();
                    // Bounce player up (Mario stomp bounce)
                    player.vy = -450;
                    player.grounded = false;
                    player.jumpHeld = false;
                    player.jumpTime = 0;
                    // If holding jump, get a super bounce
                    if (keys['b']) {
                        player.vy = -600;
                        player.jumpHeld = true;
                    }
                    spawnParticleBurst(e.x + e.w / 2, e.y, 5, '#FFD700');
                    addScore(50); // bonus for stomping
                } else {
                    damagePlayer(1);
                }
            }
        }
    }
}

// ── ARENA UPDATE ──────────────────────────────────────────────────────
function updateArena(dt) {
    if (!arena.active) return;

    if (arena.warningTimer > 0) {
        arena.warningTimer -= dt;
        if (arena.warningTimer <= 0) {
            startWave();
        }
        return;
    }

    if (arena.completeTimer > 0) {
        arena.completeTimer -= dt;
        if (arena.completeTimer <= 0) {
            arena.active = false;
            cameraLocked = false;
            sfx.arenaClear();
        }
        return;
    }

    // Spawn enemies from queue
    if (arena.spawnQueue.length > 0) {
        arena.spawnTimer -= dt;
        if (arena.spawnTimer <= 0) {
            arena.spawnTimer = 0.3;
            var type = arena.spawnQueue.shift();
            var side = Math.random() < 0.5 ? 0 : 1;
            var sx = side === 0 ? arena.x + 20 : arena.x + arena.w - 60;
            var def = enemyDefs[type];
            var sy = def.ground ? getGroundY(sx) - def.h : 80 + Math.random() * 200;
            spawnEnemy(type, sx, sy);
        }
    }

    // Check wave clear
    if (arena.spawnQueue.length === 0 && arena.enemiesRemaining <= 0 && arena.clearTimer === 0) {
        // Count active arena enemies
        var active = 0;
        for (var i = 0; i < enemies.length; i++) {
            if (enemies[i].active) active++;
        }
        if (active === 0) {
            arena.clearTimer = 1.0;
            score += 500 * arena.wave;
            sfx.waveClear();
        }
    }

    if (arena.clearTimer > 0) {
        arena.clearTimer -= dt;
        if (arena.clearTimer <= 0) {
            if (arena.wave < arena.totalWaves) {
                startWave();
            } else {
                arena.completeTimer = 2.0;
            }
        }
    }
}

// ── MAIN UPDATE ───────────────────────────────────────────────────────
function update(dt) {
    gameTime += dt;

    if (state === STATE.TITLE) {
        var shootNow = justPressed(' ', prevShoot);
        prevShoot = !!keys[' '];
        if (shootNow) {
            initAudio();
            startNewGame();
        }
        return;
    }

    if (state === STATE.GAMEOVER) {
        var shootNow = justPressed(' ', prevShoot);
        prevShoot = !!keys[' '];
        if (shootNow) {
            startNewGame();
        }
        return;
    }

    // Playing / Arena
    updatePlayer(dt);
    updateBullets(dt);
    updateEnemyBullets(dt);
    updateEnemies(dt);
    updateParticles(dt);
    updatePowerUps(dt);
    updateCoins(dt);
    checkCollisions();
    updateCamera();

    if (arena.active) {
        updateArena(dt);
    } else {
        // Terrain generation
        while (nextChunkX < camera.x + W + CHUNK_W * 2) {
            generateChunk(nextChunkX);
        }

        // Clean old chunks
        while (chunks.length > 0 && chunks[0].x + CHUNK_W < camera.x - W) {
            chunks.shift();
        }

        // Check for arena trigger
        for (var i = 0; i < chunks.length; i++) {
            if (chunks[i].isArena && player.x > chunks[i].x && player.x < chunks[i].x + 100) {
                chunks[i].isArena = false;
                startArena(chunks[i].x);
                break;
            }
        }

        // Overworld enemy spawning
        enemySpawnTimer -= dt;
        if (enemySpawnTimer <= 0) {
            enemySpawnTimer = enemySpawnRate();
            spawnOverworldEnemy();
        }
    }

    // Distance score
    var moved = camera.x - lastCameraX;
    if (moved > 0) {
        distScore += moved;
        while (distScore >= 10) {
            score++;
            distScore -= 10;
        }
    }
    lastCameraX = camera.x;

    // Screen effects
    if (screenFlash > 0) screenFlash -= dt;
    if (screenShake > 0) screenShake -= dt;
}

function startNewGame() {
    state = STATE.PLAYING;
    score = 0;
    combo = 0;
    comboTimer = 0;
    distScore = 0;
    lastCameraX = 0;
    camera.x = 0;
    cameraLocked = false;
    chunks.length = 0;
    nextChunkX = 0;
    chunksGenerated = 0;
    arena.active = false;
    enemySpawnTimer = 2.0;
    screenFlash = 0;
    screenShake = 0;

    poolClearAll(bullets);
    poolClearAll(enemyBullets);
    poolClearAll(enemies);
    poolClearAll(particles);
    poolClearAll(powerUps);
    poolClearAll(coins);

    resetPlayer();

    // Generate initial terrain
    for (var i = 0; i < 6; i++) {
        generateChunk(nextChunkX);
    }

    if (window.ARCADE) window.ARCADE.resetScore();

    playerName = (window.ARCADE && window.ARCADE.player) ? window.ARCADE.player.name : 'PLAYER';
}

function onGameOver() {
    state = STATE.GAMEOVER;
    if (window.ARCADE && score > 0) {
        window.ARCADE.postScore(score);
        arcadeScoresLoading = true;
        arcadeScores = [];
        window.ARCADE.getTopScores(8).then(function(scores) {
            arcadeScores = scores;
            arcadeScoresLoading = false;
        });
    }
}

// ── RENDER ────────────────────────────────────────────────────────────
function render() {
    var shakeX = screenShake > 0 ? (Math.random() - 0.5) * 8 : 0;
    var shakeY = screenShake > 0 ? (Math.random() - 0.5) * 8 : 0;

    ctx.clearRect(0, 0, W, H);

    if (state === STATE.TITLE) {
        renderTitle();
        return;
    }

    if (state === STATE.GAMEOVER) {
        renderGameWorld(shakeX, shakeY);
        renderGameOver();
        return;
    }

    renderGameWorld(shakeX, shakeY);

    // Screen flash
    if (screenFlash > 0) {
        ctx.globalAlpha = screenFlash * 5;
        ctx.fillStyle = '#FFF';
        ctx.fillRect(0, 0, W, H);
        ctx.globalAlpha = 1;
    }
}

function renderGameWorld(shakeX, shakeY) {
    var offX = (-camera.x + shakeX) | 0;
    var offY = shakeY | 0;

    // Sky
    ctx.drawImage(bgSky, 0, 0);

    // Parallax hills
    var hillOff = ((-camera.x * 0.1) % 3840 + 3840) % 3840;
    ctx.drawImage(bgHills, hillOff | 0, offY);
    if (hillOff + W > 3840) {
        ctx.drawImage(bgHills, (hillOff - 3840) | 0, offY);
    }

    // Parallax trees
    var treeOff = ((-camera.x * 0.3) % 3840 + 3840) % 3840;
    ctx.drawImage(bgTrees, treeOff | 0, offY);
    if (treeOff + W > 3840) {
        ctx.drawImage(bgTrees, (treeOff - 3840) | 0, offY);
    }

    // Terrain
    for (var i = 0; i < chunks.length; i++) {
        renderChunk(chunks[i], offX, offY);
    }

    // Coins
    var coinSprite = spriteCache['coin'];
    if (coinSprite) {
        for (var i = 0; i < coins.length; i++) {
            var co = coins[i];
            if (!co.active || co.collected) continue;
            var bob = Math.sin(gameTime * 4 + co.bobOffset) * 3;
            ctx.drawImage(coinSprite, (co.x - 9 + offX) | 0, (co.y - 9 + bob + offY) | 0);
        }
    }

    // Power-ups
    for (var i = 0; i < powerUps.length; i++) {
        var pu = powerUps[i];
        if (!pu.active) continue;
        var bob = Math.sin(gameTime * 4 + i) * 4;
        var sprite = spriteCache['pu_' + pu.type];
        if (sprite) {
            // Pulsing glow
            var glowAlpha = 0.3 + Math.sin(gameTime * 6) * 0.2;
            ctx.globalAlpha = glowAlpha;
            ctx.drawImage(sprite, (pu.x - 18 + offX) | 0, (pu.y - 18 + bob + offY) | 0, 36, 36);
            ctx.globalAlpha = 1;
            ctx.drawImage(sprite, (pu.x - 14 + offX) | 0, (pu.y - 14 + bob + offY) | 0);
        }
    }

    // Enemies
    for (var i = 0; i < enemies.length; i++) {
        var e = enemies[i];
        if (!e.active) continue;
        var sprite = spriteCache[e.type];
        if (sprite) {
            ctx.drawImage(sprite, (e.x + offX) | 0, (e.y + offY) | 0);
            // HP bar for mini-bosses
            if (e.maxHp >= 10) {
                var barW = e.w;
                var barH = 4;
                var barX = (e.x + offX) | 0;
                var barY = (e.y + offY - 8) | 0;
                ctx.fillStyle = '#333';
                ctx.fillRect(barX, barY, barW, barH);
                ctx.fillStyle = '#F44336';
                ctx.fillRect(barX, barY, barW * (e.hp / e.maxHp), barH);
            }
        }
    }

    // Crates
    for (var i = 0; i < chunks.length; i++) {
        var cr = chunks[i].crate;
        if (!cr || !cr.alive) continue;
        var cx = (cr.x + offX) | 0;
        var cy = (cr.y + offY) | 0;
        ctx.fillStyle = '#8D6E63';
        ctx.fillRect(cx, cy, cr.w, cr.h);
        ctx.fillStyle = '#5D4037';
        ctx.fillRect(cx + 2, cy + 2, cr.w - 4, cr.h - 4);
        ctx.fillStyle = '#FFD700';
        ctx.font = 'bold 16px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('?', cx + cr.w / 2, cy + cr.h / 2 + 1);
    }

    // Player
    if (player.alive) {
        var visible = player.invincible <= 0 || Math.floor(player.invincible * 10) % 2 === 0;
        if (visible) {
            var dir = player.facing > 0 ? 'r' : 'l';
            var frame = 'duck_' + dir + '_' + player.animFrame;
            var sprite = spriteCache[frame];
            if (sprite) {
                ctx.drawImage(sprite, (player.x + offX) | 0, (player.y + offY) | 0);
            }
            // Shield glow
            if (player.shieldHits > 0) {
                ctx.globalAlpha = 0.3 + Math.sin(gameTime * 4) * 0.15;
                ctx.fillStyle = '#2196F3';
                ctx.beginPath();
                ctx.ellipse(
                    (player.x + player.w / 2 + offX) | 0,
                    (player.y + player.h / 2 + offY) | 0,
                    player.w / 2 + 8, player.h / 2 + 8, 0, 0, Math.PI * 2
                );
                ctx.fill();
                ctx.globalAlpha = 1;
            }
        }
    }

    // Bullets
    for (var i = 0; i < bullets.length; i++) {
        var b = bullets[i];
        if (!b.active) continue;
        var sprite = spriteCache['bullet_' + b.type];
        if (sprite) {
            ctx.drawImage(sprite, (b.x - sprite.width / 2 + offX) | 0, (b.y - sprite.height / 2 + offY) | 0);
        }
    }

    // Enemy bullets
    for (var i = 0; i < enemyBullets.length; i++) {
        var eb = enemyBullets[i];
        if (!eb.active) continue;
        ctx.drawImage(spriteCache['bullet_enemy'], (eb.x - 4 + offX) | 0, (eb.y - 4 + offY) | 0);
    }

    // Particles
    for (var i = 0; i < particles.length; i++) {
        var p = particles[i];
        if (!p.active) continue;
        ctx.globalAlpha = p.life / p.maxLife;
        ctx.fillStyle = p.color;
        ctx.fillRect((p.x - p.size / 2 + offX) | 0, (p.y - p.size / 2 + offY) | 0, p.size | 0, p.size | 0);
    }
    ctx.globalAlpha = 1;

    // Arena barriers
    if (arena.active) {
        var barrierAlpha = arena.completeTimer > 0 ? arena.completeTimer / 2 : 1;
        ctx.globalAlpha = barrierAlpha * 0.8;
        ctx.fillStyle = '#FF5722';
        // Left barrier
        ctx.fillRect((arena.x - 10 + offX) | 0, 0, 10, H);
        // Right barrier
        ctx.fillRect((arena.x + arena.w + offX) | 0, 0, 10, H);
        ctx.globalAlpha = 1;

        // Warning text
        if (arena.warningTimer > 0) {
            ctx.font = 'bold 72px monospace';
            ctx.fillStyle = Math.floor(arena.warningTimer * 6) % 2 === 0 ? '#FF5722' : '#FFF';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('!! DANGER ZONE !!', W / 2, H / 2 - 40);
        }

        // Wave indicator
        if (arena.wave > 0 && arena.warningTimer <= 0 && arena.completeTimer <= 0) {
            ctx.font = 'bold 28px monospace';
            ctx.fillStyle = '#FFF';
            ctx.textAlign = 'center';
            ctx.fillText('WAVE ' + arena.wave + '/' + arena.totalWaves, W / 2, 100);
        }

        // Wave clear text
        if (arena.clearTimer > 0 && arena.wave < arena.totalWaves) {
            ctx.font = 'bold 48px monospace';
            ctx.fillStyle = '#4CAF50';
            ctx.textAlign = 'center';
            ctx.fillText('WAVE CLEARED!', W / 2, H / 2);
        }

        // Arena complete
        if (arena.completeTimer > 0) {
            ctx.font = 'bold 64px monospace';
            ctx.fillStyle = '#FFD700';
            ctx.textAlign = 'center';
            ctx.fillText('AREA CLEARED!', W / 2, H / 2);
            ctx.font = '28px monospace';
            ctx.fillStyle = '#FFF';
            ctx.fillText('+' + (500 * arena.totalWaves) + ' BONUS', W / 2, H / 2 + 50);
        }
    }

    // HUD
    renderHUD();
}

function renderChunk(chunk, offX, offY) {
    var cx = (chunk.x + offX) | 0;
    var gy = (chunk.groundY + offY) | 0;

    // Ground
    ctx.fillStyle = '#5D4037';
    ctx.fillRect(cx, gy, CHUNK_W, H - chunk.groundY + 20);
    // Grass
    ctx.fillStyle = '#66BB6A';
    ctx.fillRect(cx, gy, CHUNK_W, 8);
    // Grass tufts (deterministic based on chunk position)
    ctx.fillStyle = '#43A047';
    for (var t = 0; t < CHUNK_W; t += 40) {
        ctx.fillRect(cx + t, gy - 4, 3, 6);
        ctx.fillRect(cx + t + 12, gy - 3, 2, 5);
        ctx.fillRect(cx + t + 25, gy - 5, 2, 7);
    }

    // Gaps (draw pit)
    for (var g = 0; g < chunk.gaps.length; g++) {
        var gap = chunk.gaps[g];
        var gx = (gap.x + offX) | 0;
        ctx.fillStyle = '#000';
        ctx.fillRect(gx, gy, gap.w, H - chunk.groundY + 20);
        // Pit edge highlight
        ctx.fillStyle = '#4E342E';
        ctx.fillRect(gx - 4, gy, 4, 40);
        ctx.fillRect(gx + gap.w, gy, 4, 40);
    }

    // Platforms
    for (var p = 0; p < chunk.platforms.length; p++) {
        var pl = chunk.platforms[p];
        var px = (pl.x + offX) | 0;
        var py = (pl.y + offY) | 0;
        ctx.fillStyle = '#6D4C41';
        ctx.fillRect(px, py, pl.w, PLATFORM_H);
        ctx.fillStyle = '#66BB6A';
        ctx.fillRect(px, py, pl.w, 6);
    }

    // Decorations
    for (var d = 0; d < chunk.decorations.length; d++) {
        var dec = chunk.decorations[d];
        var dx = (dec.x + offX) | 0;
        var dy = gy;
        switch (dec.type) {
            case 0: // grass tuft
                ctx.fillStyle = '#81C784';
                ctx.fillRect(dx, dy - 12, 2, 12);
                ctx.fillRect(dx + 4, dy - 16, 2, 16);
                ctx.fillRect(dx + 8, dy - 10, 2, 10);
                break;
            case 1: // flower
                ctx.fillStyle = '#4CAF50';
                ctx.fillRect(dx + 3, dy - 18, 2, 18);
                ctx.fillStyle = dec.x % 3 === 0 ? '#FF4081' : '#FFEB3B';
                ctx.beginPath();
                ctx.arc(dx + 4, dy - 20, 5, 0, Math.PI * 2);
                ctx.fill();
                ctx.fillStyle = '#FFF';
                ctx.beginPath();
                ctx.arc(dx + 4, dy - 20, 2, 0, Math.PI * 2);
                ctx.fill();
                break;
            case 2: // rock
                ctx.fillStyle = '#9E9E9E';
                ctx.beginPath();
                ctx.ellipse(dx + 8, dy - 4, 10, 6, 0, Math.PI, 0);
                ctx.fill();
                ctx.fillStyle = '#BDBDBD';
                ctx.beginPath();
                ctx.ellipse(dx + 8, dy - 5, 7, 4, 0, Math.PI, 0);
                ctx.fill();
                break;
            case 3: // bush
                ctx.fillStyle = '#388E3C';
                ctx.beginPath();
                ctx.ellipse(dx + 10, dy - 8, 12, 10, 0, 0, Math.PI * 2);
                ctx.fill();
                ctx.fillStyle = '#43A047';
                ctx.beginPath();
                ctx.ellipse(dx + 16, dy - 6, 8, 8, 0, 0, Math.PI * 2);
                ctx.fill();
                break;
        }
    }
}

function renderHUD() {
    // Health hearts
    for (var i = 0; i < player.maxHp; i++) {
        var sprite = i < player.hp ? spriteCache['heart_full'] : spriteCache['heart_empty'];
        if (sprite) ctx.drawImage(sprite, 60 + i * 30, 40);
    }

    // Shield indicator
    if (player.shieldHits > 0) {
        ctx.font = '16px monospace';
        ctx.fillStyle = '#2196F3';
        ctx.textAlign = 'left';
        ctx.fillText('SHIELD x' + player.shieldHits, 60, 80);
    }

    // Score
    ctx.font = 'bold 36px monospace';
    ctx.fillStyle = '#FFF';
    ctx.textAlign = 'center';
    ctx.fillText(String(score).padStart(8, '0'), W / 2, 50);

    // Combo
    if (combo > 1 && comboTimer > 0) {
        ctx.font = 'bold 24px monospace';
        ctx.fillStyle = '#FFD700';
        ctx.fillText('COMBO x' + combo, W / 2, 80);
    }

    // Combo pop
    if (comboPopTimer > 0 && comboPopText) {
        ctx.globalAlpha = comboPopTimer;
        ctx.font = 'bold 20px monospace';
        ctx.fillStyle = '#FF9800';
        ctx.fillText(comboPopText, W / 2, 100 - (1 - comboPopTimer) * 30);
        ctx.globalAlpha = 1;
    }

    // Weapon
    ctx.textAlign = 'right';
    ctx.font = 'bold 24px monospace';
    var wColors = { normal: '#FFE0B2', spread: '#FF9800', laser: '#00E5FF', bounce: '#FFEB3B', rocket: '#F44336' };
    ctx.fillStyle = wColors[player.weapon] || '#FFF';
    ctx.fillText(player.weapon.toUpperCase(), W - 60, 50);

    // Bombs
    for (var b = 0; b < player.bombCount; b++) {
        var sprite = spriteCache['bomb_icon'];
        if (sprite) ctx.drawImage(sprite, W - 60 - b * 26, 60);
    }

    // Speed boost indicator
    if (player.speedBoost > 0) {
        ctx.font = '16px monospace';
        ctx.fillStyle = '#FFF';
        ctx.textAlign = 'right';
        ctx.fillText('SPEED! ' + Math.ceil(player.speedBoost) + 's', W - 60, 100);
    }

    // ── HEAT BAR (below weapon name) ──
    var heatBarX = W - 160;
    var heatBarY = 90;
    var heatBarW = 100;
    var heatBarH = 8;
    ctx.fillStyle = '#333';
    ctx.fillRect(heatBarX, heatBarY, heatBarW, heatBarH);
    var heatColor = player.heat < 60 ? '#4CAF50' : player.heat < 85 ? '#FF9800' : '#F44336';
    if (player.overheated) heatColor = Math.floor(gameTime * 8) % 2 === 0 ? '#F44336' : '#FF5722';
    ctx.fillStyle = heatColor;
    ctx.fillRect(heatBarX, heatBarY, heatBarW * (player.heat / 100), heatBarH);
    if (player.overheated) {
        ctx.font = 'bold 14px monospace';
        ctx.fillStyle = '#F44336';
        ctx.textAlign = 'right';
        ctx.fillText('OVERHEAT!', W - 60, heatBarY + 22);
    }

    // ── COIN COUNTER ──
    ctx.textAlign = 'left';
    ctx.font = 'bold 22px monospace';
    ctx.fillStyle = '#FFD700';
    var coinIcon = spriteCache['coin'];
    if (coinIcon) ctx.drawImage(coinIcon, 60, 95);
    ctx.fillText('x ' + player.coins, 84, 110);
    // Show progress to next extra life
    var coinProgress = player.coins % 20;
    ctx.fillStyle = '#555';
    ctx.fillRect(60, 118, 60, 4);
    ctx.fillStyle = '#4CAF50';
    ctx.fillRect(60, 118, 60 * (coinProgress / 20), 4);

    // Zone
    ctx.textAlign = 'right';
    ctx.font = '18px monospace';
    ctx.fillStyle = '#888';
    ctx.fillText('ZONE ' + getDiffLevel(), W - 60, H - 30);

    // Player name
    ctx.textAlign = 'left';
    ctx.font = '18px monospace';
    ctx.fillStyle = '#aaa';
    ctx.fillText(playerName, 60, 30);
}

function renderTitle() {
    // Sky background
    ctx.drawImage(bgSky, 0, 0);

    // Ground
    ctx.fillStyle = '#5D4037';
    ctx.fillRect(0, GROUND_BASE, W, H - GROUND_BASE);
    ctx.fillStyle = '#66BB6A';
    ctx.fillRect(0, GROUND_BASE, W, 8);

    // Title
    ctx.font = 'bold 140px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Shadow
    ctx.fillStyle = '#333';
    ctx.fillText('DUCK', W / 2 + 4, H / 2 - 180 + 4);
    ctx.fillText('BLASTER', W / 2 + 4, H / 2 - 50 + 4);

    // Title text
    ctx.fillStyle = '#FFD700';
    ctx.fillText('DUCK', W / 2, H / 2 - 180);
    ctx.fillStyle = '#FF4444';
    ctx.fillText('BLASTER', W / 2, H / 2 - 50);

    // Subtitle
    ctx.font = '28px monospace';
    ctx.fillStyle = '#FFF';
    ctx.fillText('The Quackening', W / 2, H / 2 + 30);

    // Animated duck
    var bobY = Math.sin(gameTime * 3) * 8;
    var duckSprite = spriteCache['duck_r_' + (Math.floor(gameTime * 6) % 4)];
    if (duckSprite) {
        ctx.drawImage(duckSprite, (W / 2 - 28) | 0, (H / 2 + 80 + bobY) | 0);
    }

    // Controls
    ctx.font = '22px monospace';
    ctx.fillStyle = '#aaa';
    ctx.fillText('A = SHOOT     B = JUMP     X = BOMB', W / 2, H / 2 + 200);
    ctx.fillText('JOYSTICK = MOVE + AIM', W / 2, H / 2 + 235);

    // Blink start
    if (Math.floor(gameTime * 2) % 2 === 0) {
        ctx.font = 'bold 36px monospace';
        ctx.fillStyle = '#FFF';
        ctx.fillText('PRESS A TO START', W / 2, H / 2 + 310);
    }
}

function renderGameOver() {
    // Dark overlay
    ctx.fillStyle = 'rgba(0,0,0,0.75)';
    ctx.fillRect(0, 0, W, H);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Game over text
    ctx.font = 'bold 80px monospace';
    ctx.fillStyle = '#F44336';
    ctx.fillText('GAME OVER', W / 2, 180);

    // Score
    ctx.font = 'bold 48px monospace';
    ctx.fillStyle = '#FFD700';
    ctx.fillText('SCORE: ' + String(score).padStart(8, '0'), W / 2, 280);

    // Zone reached
    ctx.font = '24px monospace';
    ctx.fillStyle = '#aaa';
    ctx.fillText('ZONE ' + getDiffLevel() + ' REACHED', W / 2, 330);

    // High scores
    if (arcadeScores && arcadeScores.length > 0) {
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillRect(W / 2 - 250, 370, 500, 380);

        ctx.font = 'bold 28px monospace';
        ctx.fillStyle = '#FFD700';
        ctx.fillText('HIGH SCORES', W / 2, 410);

        for (var i = 0; i < arcadeScores.length; i++) {
            var s = arcadeScores[i];
            var y = 450 + i * 36;
            ctx.font = '22px monospace';
            ctx.fillStyle = i === 0 ? '#FFD700' : '#FFF';
            ctx.textAlign = 'left';
            ctx.fillText((i + 1) + '. ' + (s.user ? s.user.name : '???'), W / 2 - 220, y);
            ctx.textAlign = 'right';
            ctx.fillText(String(s.score).padStart(8, '0'), W / 2 + 220, y);
        }
        ctx.textAlign = 'center';
    } else if (arcadeScoresLoading) {
        ctx.font = '22px monospace';
        ctx.fillStyle = '#888';
        ctx.fillText('LOADING SCORES...', W / 2, 450);
    }

    // Restart prompt
    if (Math.floor(gameTime * 2) % 2 === 0) {
        ctx.font = 'bold 30px monospace';
        ctx.fillStyle = '#FFF';
        ctx.fillText('PRESS A TO RESTART', W / 2, H - 80);
    }
}

// ── GAME LOOP ─────────────────────────────────────────────────────────
function gameLoop(timestamp) {
    var dt = timestamp - lastTime;
    lastTime = timestamp;
    if (dt > 100) dt = 100;

    accumulator += dt;
    while (accumulator >= TICK) {
        update(TICK / 1000);
        accumulator -= TICK;
    }

    render();
    requestAnimationFrame(gameLoop);
}

// ── INIT ──────────────────────────────────────────────────────────────
function init() {
    buildSprites();
    playerName = (window.ARCADE && window.ARCADE.player) ? window.ARCADE.player.name : 'PLAYER';
    lastTime = performance.now();
    gameTime = 0;
    requestAnimationFrame(gameLoop);
}

init();

// ── DEBUG / TEST API ──────────────────────────────────────────────────
window.GAME = {
    pressKey: function(key, duration) {
        keys[key] = true;
        setTimeout(function() { keys[key] = false; }, duration || 100);
    },
    holdKey: function(key) { keys[key] = true; },
    releaseKey: function(key) { keys[key] = false; },
    releaseAll: function() { for (var k in keys) keys[k] = false; },
    getState: function() {
        return {
            state: ['TITLE','PLAYING','ARENA','GAMEOVER'][state],
            playerX: Math.round(player.x),
            playerY: Math.round(player.y),
            playerHP: player.hp,
            weapon: player.weapon,
            score: score,
            combo: combo,
            bombs: player.bombCount,
            shield: player.shieldHits,
            alive: player.alive,
            grounded: player.grounded,
            cameraX: Math.round(camera.x),
            diffLevel: getDiffLevel(),
            arenaActive: arena.active,
            arenaWave: arena.wave,
            coins: player.coins,
            heat: Math.round(player.heat),
            overheated: player.overheated,
            enemies: enemies.filter(function(e){return e.active;}).length,
            bullets: bullets.filter(function(b){return b.active;}).length,
            particles: particles.filter(function(p){return p.active;}).length
        };
    },
    start: function() { keys[' '] = true; setTimeout(function(){ keys[' '] = false; }, 120); },
    moveRight: function(ms) { keys['ArrowRight'] = true; setTimeout(function(){ keys['ArrowRight'] = false; }, ms || 500); },
    moveLeft: function(ms) { keys['ArrowLeft'] = true; setTimeout(function(){ keys['ArrowLeft'] = false; }, ms || 500); },
    jump: function() { keys['b'] = true; setTimeout(function(){ keys['b'] = false; }, 120); },
    shoot: function() { keys[' '] = true; setTimeout(function(){ keys[' '] = false; }, 120); },
    shootHold: function(ms) { keys[' '] = true; setTimeout(function(){ keys[' '] = false; }, ms || 1000); },
    bomb: function() { keys['x'] = true; setTimeout(function(){ keys['x'] = false; }, 120); },
    aimUp: function() { keys['ArrowUp'] = true; setTimeout(function(){ keys['ArrowUp'] = false; }, 300); },
    setWeapon: function(w) { player.weapon = w; },
    setHP: function(hp) { player.hp = hp; },
    setScore: function(s) { score = s; },
    setBombs: function(n) { player.bombCount = n; },
    addShield: function() { player.shieldHits = 3; },
    spawnTestEnemy: function(type) {
        spawnEnemy(type || 'mushroom', player.x + 400, undefined);
    },
    spawnTestPowerUp: function(type) {
        var pu = poolGet(powerUps);
        if (pu) { pu.x = player.x + 100; pu.y = player.y - 50; pu.type = type || 'spread'; pu.life = 30; }
    },
    triggerArena: function() {
        startArena(player.x - 100);
    },
    killPlayer: function() { damagePlayer(99); },
    godMode: function() { player.hp = 99; player.maxHp = 99; player.invincible = 9999; }
};

})();

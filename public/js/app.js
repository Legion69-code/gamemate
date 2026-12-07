// PocketBase JS SDK Integration
import PocketBaseClient from "https://cdn.jsdelivr.net/npm/pocketbase@0.21.3/+esm";
const PocketBase = window.PocketBase || PocketBaseClient;

// Dynamic PocketBase host resolution:
// Connects directly to local PocketBase when running locally to avoid ngrok interstitial warnings and latency.
function resolvePocketBaseUrl() {
    if (window.POCKETBASE_URL) return window.POCKETBASE_URL;
    const host = window.location.hostname;
    // When running locally on developer machine, connect to local PocketBase
    // This matches the Authorized redirect URI (http://127.0.0.1:8090/api/oauth2-redirect) already configured in Google Cloud Console
    if (!host || host === 'localhost' || host === '127.0.0.1') {
        return 'http://127.0.0.1:8090';
    }
    // When deployed in cloud production environments (Railway, Render, Fly.io, VPS domain), use same origin
    return window.location.origin;
}

// Initialize PocketBase SDK as pb
export const pb = new PocketBase(resolvePocketBaseUrl());
if (pb && typeof pb.autoCancellation === 'function') {
    pb.autoCancellation(false);
}
// Add ngrok bypass header to any requests if routing through ngrok
if (pb && pb.beforeSend) {
    pb.beforeSend = function (url, options) {
        options.headers = Object.assign({}, options.headers, {
            'ngrok-skip-browser-warning': 'true'
        });
        return { url, options };
    };
}
window.pb = pb; // Expose globally for console testing & developer inspection

let currentUser = null;
let currentGame = "Valorant";
let chatUnsubscribe = null;
let feedUnsubscribe = null;
let allUsersCache = [];
let matchmakingTimerInterval = null;
let queueSeconds = 0;
const localTabId = 'tab_' + Math.random().toString(36).substring(2, 9);

// Default guest user profile data
const defaultProfile = {
    name: "Viper_Main",
    tag: "#NA1",
    status: "Online • Ready to Play",
    avatar: "https://images.unsplash.com/photo-1566492031773-4f4e44671857?w=150&auto=format&fit=crop&q=80",
    rank: "Diamond II",
    bio: "Controller / Initiator main. Grinding for Immortal. Good comms only.",
    discord: "Viper#1234"
};

// ============================================================================
// POCKETBASE AUTH STATE SYNC
// ============================================================================
function initPocketBaseAuth() {
    // Listen to PocketBase authStore token/model changes
    pb.authStore.onChange((token, model) => {
        if (model) {
            currentUser = model;
            const name = model.name || model.username || defaultProfile.name;
            const avatar = getPocketBaseAvatarUrl(model);
            updateProfileUI(name, avatar, currentUserPresence);
            updatePocketBasePresence(document.visibilityState === 'visible' ? "Online" : "Away");
            if (typeof initSquadRequestsSync === 'function') {
                initSquadRequestsSync();
            }
            if (typeof initDirectMessagesSync === 'function') {
                initDirectMessagesSync();
            }
        } else {
            currentUser = null;
            updateProfileUI(defaultProfile.name, defaultProfile.avatar, currentUserPresence);
            if (typeof clearAllNotifications === 'function') {
                clearAllNotifications();
            }
        }
    }, true);

    // Initial check for existing authenticated session
    if (pb.authStore.isValid && pb.authStore.model) {
        currentUser = pb.authStore.model;
        const name = currentUser.name || currentUser.username || defaultProfile.name;
        const avatar = getPocketBaseAvatarUrl(currentUser);
        updateProfileUI(name, avatar, currentUserPresence);
    }
}

function updateProfileUI(name, avatar, status) {
    const avatarEl = document.getElementById('myProfileAvatar');
    const nameEl = document.getElementById('myProfileUsername');
    const taglineEl = document.getElementById('myProfileTagline');
    
    if (avatarEl) avatarEl.src = avatar || defaultProfile.avatar;
    if (nameEl) nameEl.innerText = name || defaultProfile.name;
    if (taglineEl) taglineEl.innerHTML = `<i class="fa-solid fa-circle" style="font-size: 6px;"></i> ${status || 'Online'}`;
    
    const displayAvatar = document.getElementById('displayAvatar');
    const displayUsername = document.getElementById('displayUsername');
    if (displayAvatar) displayAvatar.src = avatar || defaultProfile.avatar;
    if (displayUsername) displayUsername.innerText = name || defaultProfile.name;
}

async function updateUserStatus(status) {
    // Update presence exclusively in PocketBase
    await updatePocketBasePresence(status);
}

// ============================================================================
// NAVIGATION & VIEW SWITCHING
// ============================================================================
window.goHome = function(e) {
    if (e && e.preventDefault) e.preventDefault();
    hideAllViews();
    
    const homeView = document.getElementById('home-view');
    if (homeView) homeView.classList.add('active-view');
    
    setActiveTopTab('navHomeTab');
    setActiveSidebarGame('sideNavHome');
    
    updateUserStatus("Browsing Home");
    const scrollArea = document.getElementById('mainScrollArea');
    if (scrollArea) scrollArea.scrollTo({ top: 0, behavior: 'smooth' });
};

window.switchGameLobby = function(gameName) {
    hideAllViews();
    currentGame = gameName;
    
    const lobbyView = document.getElementById('lobby-view');
    if (lobbyView) lobbyView.classList.add('active-view');
    
    const lobbyTitle = document.getElementById('lobbyTitle');
    if (lobbyTitle) lobbyTitle.innerText = `${gameName.toUpperCase()} SQUAD COMMS`;
    
    const chatHeader = document.getElementById('chatHeader');
    if (chatHeader) chatHeader.innerHTML = `<i class="fa-solid fa-tower-broadcast text-danger"></i> ${gameName} LIVE COMMS`;
    
    setActiveTopTab('navLobbiesTab');
    updateUserStatus(`In ${gameName} Lobby`);
    loadChat(gameName);
    loadLobbyPlayers(gameName);
    if (typeof updateVoiceRoomUI === 'function') {
        updateVoiceRoomUI();
    }
};

window.selectGame = function(gameName) {
    setActiveSidebarGame(`gameNav-${getGameNavKey(gameName)}`);
    showNotificationToast(`Selected ${gameName} — Filtering trending squads`);
    filterLobbyCards(gameName);
    
    // Smooth scroll down to trending lobbies
    const section = document.getElementById('trendingLobbiesSection');
    if (section) section.scrollIntoView({ behavior: 'smooth', block: 'start' });
};

function getGameNavKey(gameName) {
    if (gameName.includes('Valo')) return 'Valorant';
    if (gameName.includes('League')) return 'League';
    if (gameName.includes('CS')) return 'CS';
    if (gameName.includes('Apex') || gameName.includes('Mobile')) return 'Apex';
    return 'OW';
}

function setActiveSidebarGame(id) {
    document.querySelectorAll('.left-sidebar .nav-icon-btn').forEach(btn => {
        btn.classList.remove('active');
    });
    const target = document.getElementById(id);
    if (target) target.classList.add('active');
}

function setActiveTopTab(id) {
    document.querySelectorAll('.topbar-nav-link').forEach(btn => {
        btn.classList.remove('active');
    });
    const target = document.getElementById(id);
    if (target) target.classList.add('active');
}

function hideAllViews() {
    if (chatUnsubscribe) { chatUnsubscribe(); chatUnsubscribe = null; }
    document.querySelectorAll('.app-view').forEach(view => {
        view.classList.remove('active-view');
    });
}

window.openSocialFeed = function() {
    hideAllViews();
    const socialView = document.getElementById('social-view');
    if (socialView) socialView.classList.add('active-view');
    setActiveTopTab('navFeedTab');
    updateUserStatus("Browsing Community Feed");
    loadFeed();
};

window.openProfilesView = async function() {
    hideAllViews();
    const profilesView = document.getElementById('profiles-view');
    if (profilesView) profilesView.classList.add('active-view');
    setActiveTopTab('navProfilesTab');
    updateUserStatus("Finding Gamers");
    
    const container = document.getElementById('profilesGrid');
    if (container) {
        container.innerHTML = '<div class="text-center w-100 py-5"><div class="spinner-border text-danger"></div></div>';
    }
    
    let fetchedUsers = [];

    // 1. Fetch from PocketBase users collection if available
    if (pb) {
        try {
            fetchedUsers = await pb.collection('users').getFullList({ sort: '-created' });
        } catch(err) {
            console.warn('[Discover Gamers] PocketBase fetch fallback:', err);
        }
    }



    // 3. Fallback to cached presence users and mock gamers if dataset is small
    if (fetchedUsers.length < 4) {
        const existingKeys = new Set(fetchedUsers.map(u => u.id || u.uid || u.name));
        (cachedPresenceUsers.length > 0 ? cachedPresenceUsers : mockSocialUsers).forEach(u => {
            if (!existingKeys.has(u.id || u.name)) fetchedUsers.push(u);
        });
        getMockGamers().forEach(u => {
            if (!existingKeys.has(u.name)) fetchedUsers.push(u);
        });
    }

    // Explicit Rule: Exclude the current logged-in user ('Shreyan s' / currentUser) from Discover feed
    allUsersCache = fetchedUsers.filter(u => !isCurrentLoggedInUser(u));
    renderUserGrid(allUsersCache);
};

// ============================================================================
// LOBBY FILTERING & QUICK JOIN
// ============================================================================
window.filterLobbyCards = function(filterGame, pillElement) {
    const cards = document.querySelectorAll('.lobbies-3col-grid .lobby-card');
    let visibleCount = 0;
    
    cards.forEach(card => {
        const cardGame = card.getAttribute('data-game');
        if (filterGame === 'all' || !filterGame || cardGame === filterGame || (filterGame === 'LoL' && cardGame === 'League of Legends')) {
            card.style.display = 'flex';
            visibleCount++;
        } else {
            card.style.display = 'none';
        }
    });

    if (pillElement) {
        document.querySelectorAll('.filter-pills-wrap .filter-pill').forEach(pill => pill.classList.remove('active'));
        pillElement.classList.add('active');
    }

    const badgeCounter = document.getElementById('activeLobbiesCount');
    if (badgeCounter) {
        badgeCounter.innerText = `${visibleCount} Live`;
    }
};

window.quickJoinLobby = function(btn, game, lobbyTitle) {
    if (btn.classList.contains('joined')) {
        switchGameLobby(game);
        return;
    }

    btn.classList.add('joined');
    btn.innerHTML = '<i class="fa-solid fa-check"></i> Joined!';
    showNotificationToast(`Squad Joined! Connecting to ${game} comms channel...`);
    
    setTimeout(() => {
        switchGameLobby(game);
    }, 900);
};

window.scrollToLobbies = function() {
    const section = document.getElementById('trendingLobbiesSection');
    if (section) section.scrollIntoView({ behavior: 'smooth' });
};

window.refreshLobbies = function() {
    showNotificationToast("Scanning multiplayer mesh for fresh squads...");
    filterLobbyCards('all');
};

// ============================================================================
// MATCHMAKING SIMULATION MODAL
// ============================================================================
window.startMatchmaking = function() {
    queueSeconds = 0;
    const modalEl = document.getElementById('matchmakingModal');
    const modal = new bootstrap.Modal(modalEl);
    modal.show();

    const statusEl = document.getElementById('matchmakingStatusText');
    const timerEl = document.getElementById('matchmakingTimer');
    if (statusEl) statusEl.innerText = "Searching for Squad...";

    if (matchmakingTimerInterval) clearInterval(matchmakingTimerInterval);
    matchmakingTimerInterval = setInterval(() => {
        queueSeconds++;
        const mins = String(Math.floor(queueSeconds / 60)).padStart(2, '0');
        const secs = String(queueSeconds % 60).padStart(2, '0');
        if (timerEl) timerEl.innerText = `${mins}:${secs}`;

        if (queueSeconds === 6) {
            if (statusEl) statusEl.innerText = "Balancing MMR & Selecting Host...";
        }
    }, 1000);
};

window.cancelMatchmaking = function() {
    if (matchmakingTimerInterval) {
        clearInterval(matchmakingTimerInterval);
        matchmakingTimerInterval = null;
    }
    showNotificationToast("Matchmaking queue cancelled");
};

window.simulateMatchFound = function() {
    if (matchmakingTimerInterval) {
        clearInterval(matchmakingTimerInterval);
        matchmakingTimerInterval = null;
    }
    const statusEl = document.getElementById('matchmakingStatusText');
    if (statusEl) {
        statusEl.innerHTML = '<span class="text-success"><i class="fa-solid fa-check-circle me-2"></i> MATCH FOUND!</span>';
    }
    showNotificationToast("Match Found! Launching Valorant Competitive Squad...");
    
    setTimeout(() => {
        bootstrap.Modal.getInstance(document.getElementById('matchmakingModal'))?.hide();
        switchGameLobby('Valorant');
    }, 1200);
};

// ============================================================================
// CREATE & SYNC LOBBIES (POCKETBASE REAL-TIME SYNC)
// ============================================================================
window.openCreateLobbyModal = function() {
    new bootstrap.Modal(document.getElementById('createLobbyModal')).show();
};

export function getLobbyThumbnail(game) {
    if (!game) return "images/valorant-competitive.jpeg";
    const g = String(game).toLowerCase();
    if (g.includes('valo')) return "images/valorant-competitive.jpeg";
    if (g.includes('cs')) return "https://cdn.cloudflare.steamstatic.com/steam/apps/730/header.jpg";
    if (g.includes('league') || g.includes('lol')) return "images/league-of-legends.jpg";
    if (g.includes('apex')) return "https://cdn.cloudflare.steamstatic.com/steam/apps/1172470/header.jpg";
    return "images/valorant-competitive.jpeg";
}
window.getLobbyThumbnail = getLobbyThumbnail;

export function createLobbyCardElement(lobby) {
    const card = document.createElement('div');
    card.className = 'lobby-card';
    card.setAttribute('data-game', lobby.game || 'Valorant');
    if (lobby.id) {
        card.id = `lobby-card-${lobby.id}`;
    }

    const thumbUrl = getLobbyThumbnail(lobby.game);
    const game = escapeHtml(lobby.game || 'Valorant');
    const rank = escapeHtml(lobby.rank || 'Open');
    const title = escapeHtml(lobby.title || `${game} Competitive Squad`);
    const desc = escapeHtml(lobby.desc || "Mic required, competitive mindset, let's win together.");
    const hostId = escapeHtml(lobby.host_id || 'host');
    const hostName = escapeHtml(lobby.host_name || 'Dedicated Host');
    const slotsTaken = Math.max(1, Number(lobby.slots_taken) || 1);
    const maxSlots = Math.max(2, Number(lobby.max_slots) || 5);

    const isHost = (currentUser && lobby.host_id && currentUser.id === lobby.host_id);
    const actionBtnHtml = isHost
        ? `<button class="btn-join-lobby is-host" disabled title="You are hosting this squad">
             <i class="fa-solid fa-crown me-1"></i> Your Squad
           </button>`
        : `<button class="btn-join-lobby" onclick="handleJoinSquadClick(this, '${lobby.id}', '${hostId}', '${game}', '${title}')">
             <i class="fa-solid fa-user-plus me-1"></i> Join Squad
           </button>`;

    let pipsHtml = '';
    for (let i = 0; i < maxSlots; i++) {
        pipsHtml += `<span class="slot-pip ${i < slotsTaken ? 'filled' : ''}"></span>`;
    }

    card.innerHTML = `
        <div class="lobby-card-thumb-wrap">
          <img src="${thumbUrl}" alt="${game}" class="lobby-card-thumb">
          <div class="lobby-thumb-gradient"></div>
          <span class="card-tag-game">${game}</span>
          <span class="card-tag-rank">${rank}</span>
        </div>
        <div class="lobby-card-body">
          <div class="lobby-meta-row">
            <span class="lobby-region"><i class="fa-solid fa-wifi"></i> Host: ${hostName}</span>
            <span>Custom Squad</span>
          </div>
          <h4 class="lobby-card-title">${title}</h4>
          <p class="lobby-card-desc">${desc}</p>
          <div class="lobby-card-footer">
            <div class="lobby-slots-indicator">
              <div class="slots-pips">
                ${pipsHtml}
              </div>
              <span class="slots-text">${slotsTaken}/${maxSlots} Players</span>
            </div>
            ${actionBtnHtml}
          </div>
        </div>
    `;
    return card;
}
window.createLobbyCardElement = createLobbyCardElement;

window.confirmCreateLobby = async function() {
    const game = document.getElementById('lobbyGameSelect')?.value || 'Valorant';
    const title = document.getElementById('lobbyTitleInput')?.value.trim() || `${game} Competitive Squad`;
    const rank = document.getElementById('lobbyRankSelect')?.value || 'Open';
    const desc = document.getElementById('lobbyDescInput')?.value.trim() || "Mic required, competitive mindset, let's win together.";
    
    const hostId = currentUser ? currentUser.id : ('guest_' + localTabId);
    const hostName = currentUser ? (currentUser.name || currentUser.username || defaultProfile.name) : defaultProfile.name;
    const hostAvatar = currentUser ? getPocketBaseAvatarUrl(currentUser) : defaultProfile.avatar;

    try {
        await pb.collection('lobbies').create({
            game,
            title,
            rank,
            desc,
            host_id: hostId,
            host_name: hostName,
            host_avatar: hostAvatar,
            slots_taken: 1,
            max_slots: 5,
            members: JSON.stringify([hostId])
        });
        showNotificationToast(`Lobby "${title}" launched successfully!`);
    } catch (err) {
        console.error("[PocketBase Lobbies] Create lobby error:", err);
        showNotificationToast(`Lobby saved locally: ${err.message || 'Offline'}`);
    }

    bootstrap.Modal.getInstance(document.getElementById('createLobbyModal'))?.hide();
    scrollToLobbies();
};

let lobbiesSubscribed = false;
export async function initLobbiesSync() {
    const grid = document.getElementById('lobbiesGrid');
    if (!grid) return;

    try {
        const lobbies = await pb.collection('lobbies').getFullList({ sort: '-created' });
        if (lobbies && lobbies.length > 0) {
            // Render existing dynamic lobbies into #lobbiesGrid in reverse order so latest is on top
            [...lobbies].reverse().forEach(lobby => {
                if (!document.getElementById(`lobby-card-${lobby.id}`)) {
                    const card = createLobbyCardElement(lobby);
                    grid.prepend(card);
                }
            });
            filterLobbyCards('all');
        }
    } catch (err) {
        console.warn("[PocketBase Lobbies] Fetch lobbies fallback:", err);
    }

    if (lobbiesSubscribed) return;

    try {
        await pb.collection('lobbies').subscribe('*', function(e) {
            console.log("[PocketBase Lobbies SSE]", e.action, e.record);
            if (e.action === 'create' && e.record) {
                const existing = document.getElementById(`lobby-card-${e.record.id}`);
                if (!existing) {
                    const newCard = createLobbyCardElement(e.record);
                    grid.prepend(newCard);
                    filterLobbyCards('all');
                    showNotificationToast(`New lobby: "${e.record.title || e.record.game}" appeared!`);
                }
            }
        });
        lobbiesSubscribed = true;
        console.log("[PocketBase] Subscribed to real-time lobbies collection (*)");
    } catch (subErr) {
        console.warn("[PocketBase Lobbies SSE] Subscription error:", subErr);
    }
}
window.initLobbiesSync = initLobbiesSync;

// ============================================================================
// LOBBY MATCHMAKING & REAL-TIME SQUAD JOIN REQUESTS (POCKETBASE SSE)
// ============================================================================

let squadPendingRequests = [];
const activeRequestButtons = new Map();

let sharedNotificationAudioCtx = null;
function playNotificationSound() {
    try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        if (!sharedNotificationAudioCtx || sharedNotificationAudioCtx.state === 'closed') {
            sharedNotificationAudioCtx = new AudioCtx();
        }
        const ctx = sharedNotificationAudioCtx;
        if (ctx.state === 'suspended') {
            ctx.resume();
        }
        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();

        osc.type = 'sine';
        osc.frequency.setValueAtTime(587.33, now); // D5
        osc.frequency.exponentialRampToValueAtTime(880.00, now + 0.12); // A5

        gain.gain.setValueAtTime(0, now);
        gain.gain.linearRampToValueAtTime(0.2, now + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);

        osc.connect(gain);
        gain.connect(ctx.destination);

        osc.start(now);
        osc.stop(now + 0.36);
    } catch (e) {
        // Ignored if user hasn't interacted with document yet
    }
}
window.playNotificationSound = playNotificationSound;

window.handleJoinSquadClick = async function(btn, lobbyId, hostId, game, title) {
    if (!btn) return;

    if (btn.classList.contains('joined')) {
        showNotificationToast(`Squad already joined! Connecting to ${game || 'Valorant'} comms...`);
        switchGameLobby(game || 'Valorant');
        return;
    }
    if (btn.classList.contains('pending')) {
        showNotificationToast("Squad join request is already pending host response...");
        return;
    }

    const myId = currentUser ? currentUser.id : ('guest_' + localTabId);
    if (hostId && (hostId === myId || (currentUser && hostId === currentUser.id))) {
        showNotificationToast("You are the host of this squad!");
        return;
    }

    btn.classList.add('pending');
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin me-1"></i> Request Pending...';
    btn.disabled = true;

    const requesterName = currentUser ? (currentUser.name || currentUser.username || defaultProfile.name) : defaultProfile.name;
    const requesterAvatar = currentUser ? getPocketBaseAvatarUrl(currentUser) : defaultProfile.avatar;
    const requesterRank = currentUser ? (currentUser.rank || defaultProfile.rank) : defaultProfile.rank;

    let requestRecord = null;
    try {
        requestRecord = await pb.collection('squad_requests').create({
            lobby_id: lobbyId || 'lobby_' + Date.now(),
            lobby_title: title || `${game || 'Valorant'} Squad`,
            game: game || 'Valorant',
            host_id: hostId || 'host',
            requester_id: myId,
            requester_name: requesterName,
            requester_avatar: requesterAvatar,
            requester_rank: requesterRank,
            status: 'pending'
        });
        showNotificationToast(`Squad request sent to host for "${title || game}"!`);
        if (requestRecord && requestRecord.id) {
            activeRequestButtons.set(requestRecord.id, btn);
        }
    } catch (err) {
        console.warn("[Squad Requests] Create request error, falling back locally:", err);
        const fallbackId = 'req_' + Math.random().toString(36).substring(2, 9);
        requestRecord = {
            id: fallbackId,
            lobby_id: lobbyId || 'lobby_' + Date.now(),
            lobby_title: title || `${game || 'Valorant'} Squad`,
            game: game || 'Valorant',
            host_id: hostId || 'host',
            requester_id: myId,
            requester_name: requesterName,
            requester_avatar: requesterAvatar,
            requester_rank: requesterRank,
            status: 'pending'
        };
        activeRequestButtons.set(fallbackId, btn);
        showNotificationToast(`Squad request queued! Waiting for host...`);
    }

    if (hostId && String(hostId).startsWith('mock_')) {
        simulateMockHostResponse(requestRecord, btn, game, title);
    }
};

function simulateMockHostResponse(record, btn, game, title) {
    setTimeout(async () => {
        if (record && record.id && !record.id.startsWith('req_')) {
            try {
                await pb.collection('squad_requests').update(record.id, { status: 'accepted' });
                return;
            } catch (e) {
                // Fallback to local handling
            }
        }
        handleSquadRequestAccepted(record, btn);
    }, 2500);
}

function handleSquadRequestAccepted(record, btn) {
    if (!btn && record && record.id) {
        btn = activeRequestButtons.get(record.id);
    }
    if (!btn && record && record.lobby_id) {
        const lobbyCard = document.getElementById(`lobby-card-${record.lobby_id}`);
        if (lobbyCard) {
            btn = lobbyCard.querySelector('.btn-join-lobby');
        }
    }

    if (btn) {
        btn.classList.remove('pending');
        btn.classList.add('joined');
        btn.disabled = false;
        btn.innerHTML = '<i class="fa-solid fa-check me-1"></i> Squad Joined';
    }

    playNotificationSound();
    const squadTitle = record ? (record.lobby_title || record.game || 'Squad') : 'Squad';
    showNotificationToast(`Squad request ACCEPTED! Welcome to "${squadTitle}".`);

    setTimeout(() => {
        switchGameLobby(record?.game || 'Valorant');
    }, 1200);
}

function handleSquadRequestDeclined(record, btn) {
    if (!btn && record && record.id) {
        btn = activeRequestButtons.get(record.id);
    }
    if (!btn && record && record.lobby_id) {
        const lobbyCard = document.getElementById(`lobby-card-${record.lobby_id}`);
        if (lobbyCard) {
            btn = lobbyCard.querySelector('.btn-join-lobby');
        }
    }

    if (btn) {
        btn.classList.remove('pending');
        btn.disabled = false;
        btn.innerHTML = '<i class="fa-solid fa-user-plus me-1"></i> Join Squad';
    }

    const squadTitle = record ? (record.lobby_title || record.game || 'Squad') : 'Squad';
    showNotificationToast(`Host was unable to accept squad request for "${squadTitle}".`);
}

function showSquadRequestBanner(record) {
    const container = document.getElementById('squadNotificationContainer');
    if (!container || !record) return;

    if (document.getElementById(`squad-banner-${record.id}`)) return;

    const banner = document.createElement('div');
    banner.className = 'squad-request-card';
    banner.id = `squad-banner-${record.id}`;

    const game = escapeHtml(record.game || 'Valorant');
    const lobbyTitle = escapeHtml(record.lobby_title || `${game} Squad`);
    const requesterName = escapeHtml(record.requester_name || 'Gamer');
    const requesterRank = escapeHtml(record.requester_rank || 'Unranked');
    const requesterAvatar = record.requester_avatar || defaultProfile.avatar;

    banner.innerHTML = `
        <div class="squad-request-header">
          <span class="badge-request-type"><i class="fa-solid fa-gamepad me-1"></i> ${game} Squad Request</span>
          <button class="btn btn-sm text-secondary p-0 border-0 bg-transparent" onclick="dismissSquadBanner('${record.id}')" title="Dismiss">
            <i class="fa-solid fa-xmark"></i>
          </button>
        </div>
        <div class="squad-request-body">
          <img src="${requesterAvatar}" alt="${requesterName}" class="squad-request-avatar" onerror="this.src='${defaultProfile.avatar}'">
          <div class="squad-request-info">
            <div class="squad-request-name">
              <span>${requesterName}</span>
              <span class="badge bg-secondary text-white py-0 px-2" style="font-size: 0.68rem;">${requesterRank}</span>
            </div>
            <div class="squad-request-lobby"><i class="fa-solid fa-door-open me-1 text-purple"></i> Wants to join: <strong>${lobbyTitle}</strong></div>
          </div>
        </div>
        <div class="squad-request-actions">
          <button class="btn btn-success btn-sm rounded-pill" onclick="respondToSquadRequest('${record.id}', 'accepted')">
            <i class="fa-solid fa-check me-1"></i> Accept
          </button>
          <button class="btn btn-outline-danger btn-sm rounded-pill" onclick="respondToSquadRequest('${record.id}', 'declined')">
            <i class="fa-solid fa-xmark me-1"></i> Decline
          </button>
        </div>
    `;

    container.prepend(banner);

    setTimeout(() => {
        dismissSquadBanner(record.id);
    }, 25000);
}

window.dismissSquadBanner = function(requestId) {
    const banner = document.getElementById(`squad-banner-${requestId}`);
    if (banner) {
        banner.style.opacity = '0';
        banner.style.transform = 'translateX(50px)';
        setTimeout(() => banner.remove(), 250);
    }
};

window.respondToSquadRequest = async function(requestId, status) {
    dismissSquadBanner(requestId);

    try {
        await pb.collection('squad_requests').update(requestId, { status });
    } catch (err) {
        console.warn("[Squad Requests] Update error:", err);
    }

    const req = squadPendingRequests.find(r => r.id === requestId);
    if (req) {
        req.status = status;
    }
    squadPendingRequests = squadPendingRequests.filter(r => r.id !== requestId);
    renderSquadNotifDropdown();

    if (status === 'accepted') {
        showNotificationToast("Squad request accepted! Gamer added to your squad.");
    } else {
        showNotificationToast("Squad request declined.");
    }
};

window.toggleSquadNotifDropdown = function(event) {
    if (event) event.stopPropagation();
    const dropdown = document.getElementById('squadNotifDropdown');
    if (!dropdown) return;
    dropdown.classList.toggle('show');
    renderSquadNotifDropdown();
};

if (typeof document !== 'undefined') {
    document.addEventListener('click', (e) => {
        const dropdown = document.getElementById('squadNotifDropdown');
        const notifBtn = document.getElementById('topbarNotifBtn');
        if (dropdown && dropdown.classList.contains('show')) {
            if (!dropdown.contains(e.target) && !notifBtn?.contains(e.target)) {
                dropdown.classList.remove('show');
            }
        }
    });
}

function renderSquadNotifDropdown() {
    const list = document.getElementById('squadNotifList');
    const countBadge = document.getElementById('squadNotifCount');
    const dropdownBadge = document.getElementById('notifDropdownBadge');
    if (!list) return;

    const pending = squadPendingRequests.filter(r => r.status === 'pending');

    if (countBadge) {
        if (pending.length > 0) {
            countBadge.innerText = pending.length;
            countBadge.classList.remove('d-none');
        } else {
            countBadge.classList.add('d-none');
        }
    }

    if (dropdownBadge) {
        dropdownBadge.innerText = `${pending.length} Pending`;
    }

    if (pending.length === 0) {
        list.innerHTML = `
            <div class="squad-notif-dropdown-empty">
              <i class="fa-solid fa-bell-slash fs-4 mb-2 d-block opacity-50"></i>
              No pending squad requests.<br>When gamers request to join your squads, they'll appear here!
            </div>
        `;
        return;
    }

    list.innerHTML = pending.map(req => {
        const game = escapeHtml(req.game || 'Valorant');
        const lobbyTitle = escapeHtml(req.lobby_title || `${game} Squad`);
        const requesterName = escapeHtml(req.requester_name || 'Gamer');
        const requesterRank = escapeHtml(req.requester_rank || 'Unranked');
        const requesterAvatar = req.requester_avatar || defaultProfile.avatar;

        return `
            <div class="squad-notif-dropdown-item" id="dropdown-req-${req.id}">
              <div class="d-flex align-items-center gap-2 mb-2">
                <img src="${requesterAvatar}" alt="${requesterName}" class="rounded-circle border border-primary" style="width: 32px; height: 32px; object-fit: cover;" onerror="this.src='${defaultProfile.avatar}'">
                <div class="flex-grow-1 min-w-0">
                  <div class="fw-bold text-white small d-flex justify-content-between align-items-center">
                    <span>${requesterName}</span>
                    <span class="badge bg-secondary py-0 px-2" style="font-size: 0.65rem;">${requesterRank}</span>
                  </div>
                  <div class="text-secondary text-truncate" style="font-size: 0.72rem;">
                    For: ${lobbyTitle} (${game})
                  </div>
                </div>
              </div>
              <div class="d-flex gap-2">
                <button class="btn btn-sm btn-success flex-grow-1 py-1 small rounded-pill fw-bold" onclick="respondToSquadRequest('${req.id}', 'accepted')">
                  <i class="fa-solid fa-check me-1"></i> Accept
                </button>
                <button class="btn btn-sm btn-outline-danger flex-grow-1 py-1 small rounded-pill fw-bold" onclick="respondToSquadRequest('${req.id}', 'declined')">
                  <i class="fa-solid fa-xmark me-1"></i> Decline
                </button>
              </div>
            </div>
        `;
    }).join('');
}

window.clearAllNotifications = function() {
    squadPendingRequests = [];
    const container = document.getElementById('squadNotificationContainer');
    if (container) container.innerHTML = '';
    renderSquadNotifDropdown();
    showNotificationToast("Squad notifications cleared.");
};

window.simulateTestSquadRequest = function() {
    const testNames = ["Phoenix_Flame", "Reyna_Huntress", "SovaDarts_NA", "Jett_Wind", "GhostOperator"];
    const testRanks = ["Ascendant II", "Immortal 1", "Diamond III", "Platinum I"];
    const testGames = ["Valorant", "CS:GO 2", "Apex Legends", "League of Legends"];
    const randomName = testNames[Math.floor(Math.random() * testNames.length)];
    const randomRank = testRanks[Math.floor(Math.random() * testRanks.length)];
    const randomGame = testGames[Math.floor(Math.random() * testGames.length)];

    const testRecord = {
        id: 'test_req_' + Date.now(),
        lobby_id: 'test_lobby',
        lobby_title: `${randomGame} Competitive 5v5`,
        game: randomGame,
        host_id: currentUser ? currentUser.id : ('guest_' + localTabId),
        requester_id: 'test_user_' + Math.random().toString(36).substring(2, 6),
        requester_name: randomName,
        requester_avatar: `https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=100&auto=format&fit=crop&q=80`,
        requester_rank: randomRank,
        status: 'pending'
    };

    squadPendingRequests.unshift(testRecord);
    renderSquadNotifDropdown();
    showSquadRequestBanner(testRecord);
    playNotificationSound();
    showNotificationToast(`[Simulation] Incoming squad request from ${randomName}!`);
};

let squadRequestsSubscribed = false;
export async function initSquadRequestsSync() {
    try {
        const myId = currentUser ? currentUser.id : null;
        if (myId) {
            const records = await pb.collection('squad_requests').getFullList({
                filter: `host_id = "${myId}" && status = "pending"`,
                sort: '-created'
            });
            if (records && records.length > 0) {
                squadPendingRequests = records;
                renderSquadNotifDropdown();
            }
        }
    } catch (err) {
        console.warn("[Squad Requests] Initial list error:", err);
    }

    if (squadRequestsSubscribed) return;

    try {
        await pb.collection('squad_requests').subscribe('*', function(e) {
            squadRequestsSubscribed = true;
            console.log("[PocketBase Squad Requests SSE]", e.action, e.record);
            const myId = currentUser ? currentUser.id : ('guest_' + localTabId);

            if (e.action === 'create') {
                if (e.record.host_id === myId || (currentUser && e.record.host_id === currentUser.id)) {
                    squadPendingRequests.unshift(e.record);
                    renderSquadNotifDropdown();
                    showSquadRequestBanner(e.record);
                    playNotificationSound();
                }
            } else if (e.action === 'update') {
                if (e.record.requester_id === myId || (currentUser && e.record.requester_id === currentUser.id)) {
                    if (e.record.status === 'accepted') {
                        handleSquadRequestAccepted(e.record);
                    } else if (e.record.status === 'declined') {
                        handleSquadRequestDeclined(e.record);
                    }
                }

                if (e.record.host_id === myId || (currentUser && e.record.host_id === currentUser.id)) {
                    if (e.record.status !== 'pending') {
                        dismissSquadBanner(e.record.id);
                        squadPendingRequests = squadPendingRequests.filter(r => r.id !== e.record.id);
                        renderSquadNotifDropdown();
                    }
                }
            } else if (e.action === 'delete') {
                dismissSquadBanner(e.record.id);
                squadPendingRequests = squadPendingRequests.filter(r => r.id !== e.record.id);
                renderSquadNotifDropdown();
            }
        });
        console.log("[PocketBase] Subscribed to real-time squad_requests collection (*)");
    } catch (subErr) {
        console.warn("[Squad Requests SSE] Subscribe error:", subErr);
    }
}
window.initSquadRequestsSync = initSquadRequestsSync;

// ============================================================================
// POCKETBASE USER PRESENCE & REAL-TIME SOCIAL ROSTER
// ============================================================================
let currentUserPresence = 'Online';
let cachedPresenceUsers = [];

// Fallback social roster if PocketBase server is offline during local review
let mockSocialUsers = [
    { id: 'u1', name: 'Astraea#777', status: 'Playing Valorant', avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=100&auto=format&fit=crop&q=80' },
    { id: 'u2', name: 'GhostRider', status: 'Playing CS:GO 2', avatar: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=100&auto=format&fit=crop&q=80' },
    { id: 'u3', name: 'Valkyrie_99', status: 'Playing League of Legends', avatar: 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=100&auto=format&fit=crop&q=80' },
    { id: 'u4', name: 'CyberKage', status: 'Online', avatar: 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=100&auto=format&fit=crop&q=80' },
    { id: 'u5', name: 'NeonPulse', status: 'Playing Apex Legends', avatar: 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=100&auto=format&fit=crop&q=80' },
    { id: 'u6', name: 'FrostByte', status: 'Offline', lastSeen: '45m ago', avatar: 'https://images.unsplash.com/photo-1570295999919-56ceb5ecca61?w=100&auto=format&fit=crop&q=80' },
    { id: 'u7', name: 'ShadowKite', status: 'Offline', lastSeen: '3h ago', avatar: 'https://images.unsplash.com/photo-1527980965255-d3b416303d12?w=100&auto=format&fit=crop&q=80' },
    { id: 'u8', name: 'RoguePilot', status: 'Offline', lastSeen: 'Yesterday', avatar: 'https://images.unsplash.com/photo-1580489944761-15a19d654956?w=100&auto=format&fit=crop&q=80' },
    { id: 'u9', name: 'ApexSniper', status: 'Offline', lastSeen: '2d ago', avatar: 'https://images.unsplash.com/photo-1544005313-94ddf0286df2?w=100&auto=format&fit=crop&q=80' }
];

// BroadcastChannel for cross-tab localhost presence synchronization fallback
const presenceChannel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('gamemate_localhost_presence') : null;

// ============================================================================
// HELPER: EXCLUDE CURRENT LOGGED-IN USER FROM DISCOVER / FIND GAMERS
// ============================================================================
export function isCurrentLoggedInUser(u) {
    if (!u) return false;

    // 1. Check against PocketBase authenticated model (pb.authStore.model)
    const pbModel = pb?.authStore?.model;
    if (pbModel) {
        if (u.id && u.id === pbModel.id) return true;
        if (u.uid && u.uid === pbModel.id) return true;
        if (u.username && pbModel.username && u.username.toLowerCase().trim() === pbModel.username.toLowerCase().trim()) return true;
        if (u.name && pbModel.name && u.name.toLowerCase().trim() === pbModel.name.toLowerCase().trim()) return true;
        if (u.email && pbModel.email && u.email.toLowerCase().trim() === pbModel.email.toLowerCase().trim()) return true;
    }

    // 2. Check against currentUser object
    if (currentUser) {
        const curId = currentUser.id || currentUser.uid;
        if (curId && (u.id === curId || u.uid === curId)) return true;

        const curName = currentUser.name || currentUser.displayName || currentUser.username;
        if (curName) {
            const cleanCurName = curName.toLowerCase().trim();
            if (u.name && u.name.toLowerCase().trim() === cleanCurName) return true;
            if (u.username && u.username.toLowerCase().trim() === cleanCurName) return true;
        }
    }

    // 3. Check against DOM profile username (#myProfileUsername)
    const profileNameEl = document.getElementById('myProfileUsername');
    if (profileNameEl) {
        const activeName = profileNameEl.innerText.toLowerCase().trim();
        if (activeName && activeName !== 'gamer' && activeName !== 'viper_main') {
            if (u.name && u.name.toLowerCase().trim() === activeName) return true;
            if (u.username && u.username.toLowerCase().trim() === activeName) return true;
        }
    }

    // 4. Specific safeguard requested for 'Shreyan s' / 'Shreyan'
    const nameStr = (u.name || u.username || '').toLowerCase().trim();
    if (nameStr === 'shreyan s' || nameStr === 'shreyans' || nameStr === 'shreyan') {
        return true;
    }

    return false;
}
window.isCurrentLoggedInUser = isCurrentLoggedInUser;

// ============================================================================
// DYNAMIC GLOBAL ONLINE COUNTER (TOPBAR)
// ============================================================================
// Calculates actual number of online users: in PocketBase, counts where status != 'Offline'.
// Falls back to currentUsersArray.filter(u => u.status !== 'Offline').length
export async function updateGlobalOnlineCounter(currentUsersArray = null) {
    const counterEl = document.getElementById('globalOnlineCount') || 
                      document.querySelector('.topbar-badge-pill span:not(.pulse-dot)');
    if (!counterEl) return;

    let onlineCount = 0;

    if (currentUsersArray && Array.isArray(currentUsersArray) && currentUsersArray.length > 0) {
        onlineCount = currentUsersArray.filter(u => u && u.status && u.status !== 'Offline').length;
    } else if (pb && pb.authStore) {
        try {
            // Count all users in users collection where status is NOT 'Offline'
            const onlineRecords = await pb.collection('users').getFullList({
                filter: 'status != "Offline"'
            });
            onlineCount = onlineRecords.length;
        } catch (err) {
            // If the database isn't fully connected yet, use currentUsersArray.filter(u => u.status !== 'Offline').length
            const fallbackArray = cachedPresenceUsers.length > 0 ? cachedPresenceUsers : mockSocialUsers;
            onlineCount = fallbackArray.filter(u => u && u.status && u.status !== 'Offline').length;
        }
    } else {
        const fallbackArray = cachedPresenceUsers.length > 0 ? cachedPresenceUsers : mockSocialUsers;
        onlineCount = fallbackArray.filter(u => u && u.status && u.status !== 'Offline').length;
    }

    // Update DOM element to reflect real number (e.g., '5 GAMERS ONLINE')
    counterEl.innerText = `${onlineCount} GAMERS ONLINE`;
}
window.updateGlobalOnlineCounter = updateGlobalOnlineCounter;

// ============================================================================
// 1. WRITE USER PRESENCE TO POCKETBASE
// ============================================================================
// Function that updates the user's record in the PocketBase users collection
export async function updatePocketBasePresence(status) {
    if (pb && pb.authStore && pb.authStore.isValid && pb.authStore.model) {
        try {
            await pb.collection('users').update(pb.authStore.model.id, { status: status });
            console.log(`[PocketBase] Successfully updated presence to '${status}' for user ${pb.authStore.model.id}`);
        } catch (err) {
            console.error('[PocketBase] Failed to update user presence:', err);
        }
    }
}
window.updatePocketBasePresence = updatePocketBasePresence;

// Visibility Change Event Listener:
// When document.visibilityState === 'visible', use pb.collection('users').update(pb.authStore.model.id, { status: 'Online' }).
// When it is 'hidden', update the status to 'Away'.
document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
        if (pb && pb.authStore && pb.authStore.isValid && pb.authStore.model) {
            pb.collection('users').update(pb.authStore.model.id, { status: 'Online' })
                .catch(err => console.error('[PocketBase] Error updating status to Online:', err));
        }
        setUserPresence('Online');
    } else if (document.visibilityState === 'hidden') {
        if (pb && pb.authStore && pb.authStore.isValid && pb.authStore.model) {
            pb.collection('users').update(pb.authStore.model.id, { status: 'Away' })
                .catch(err => console.error('[PocketBase] Error updating status to Away:', err));
        }
        setUserPresence('Away');
    }
});

// Window focus fallback
window.addEventListener('focus', () => {
    if (document.visibilityState === 'visible' && currentUserPresence !== 'Online') {
        if (pb && pb.authStore && pb.authStore.isValid && pb.authStore.model) {
            pb.collection('users').update(pb.authStore.model.id, { status: 'Online' }).catch(() => {});
        }
        setUserPresence('Online');
    }
});

// BeforeUnload Event Listener:
// When the user closes the browser or tab, send a final update changing their status to 'Offline'.
window.addEventListener('beforeunload', () => {
    if (pb && pb.authStore && pb.authStore.isValid && pb.authStore.model) {
        const userId = pb.authStore.model.id;
        // 1. Primary PocketBase SDK update
        pb.collection('users').update(userId, { status: 'Offline' }).catch(() => {});

        // 2. Fetch keepalive fallback to guarantee network request delivery during tab destruction
        try {
            if (window.fetch) {
                fetch(`${pb.baseUrl}/api/collections/users/records/${userId}`, {
                    method: 'PATCH',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': pb.authStore.token ? `Bearer ${pb.authStore.token}` : ''
                    },
                    body: JSON.stringify({ status: 'Offline' }),
                    keepalive: true
                }).catch(() => {});
            }
        } catch (e) {}
    }
    setUserPresence('Offline', true);
});

// Main Client Presence Controller
function setUserPresence(status, isDisconnecting = false) {
    currentUserPresence = status;

    // 1. Update Profile UI (Tagline & Status Dot)
    updatePresenceProfileUI(status);

    // 2. Update PocketBase if logged in
    updatePocketBasePresence(status);

    // 3. Update Global Online Counter
    updateGlobalOnlineCounter();

    // 4. Localhost multi-tab synchronization fallback
    syncLocalhostPresence(status, isDisconnecting);
}

function updatePresenceProfileUI(status) {
    const dot = document.querySelector('.profile-status-dot');
    const taglineEl = document.getElementById('myProfileTagline');
    
    if (dot) {
        dot.className = 'profile-status-dot';
        if (status === 'Online') {
            dot.classList.add('dot-online');
        } else if (status === 'Away') {
            dot.classList.add('dot-away');
        } else {
            dot.classList.add('dot-offline');
        }
    }

    if (taglineEl) {
        if (status === 'Online') {
            taglineEl.innerHTML = `<i class="fa-solid fa-circle" style="font-size: 6px; color: var(--status-online);"></i> Online • Ready`;
        } else if (status === 'Away') {
            taglineEl.innerHTML = `<i class="fa-solid fa-circle" style="font-size: 6px; color: var(--status-away);"></i> Away • Inactive`;
        } else {
            taglineEl.innerHTML = `<i class="fa-solid fa-circle" style="font-size: 6px; color: var(--status-offline);"></i> Offline`;
        }
    }
}

function syncLocalhostPresence(status, isDisconnecting = false) {
    const payload = {
        tabId: localTabId,
        userName: currentUser ? (currentUser.displayName || currentUser.name || currentUser.username) : defaultProfile.name,
        avatar: currentUser ? (currentUser.photoURL || currentUser.avatar) : defaultProfile.avatar,
        status: status,
        isDisconnecting: isDisconnecting,
        timestamp: Date.now()
    };

    if (presenceChannel) {
        try {
            presenceChannel.postMessage(payload);
        } catch(e) {}
    }
}

// Receive presence from other localhost tabs
if (presenceChannel) {
    presenceChannel.onmessage = (event) => {
        const data = event.data;
        if (!data || data.tabId === localTabId) return;

        handleUserPresenceUpdate({
            id: data.tabId,
            name: data.userName,
            username: data.userName,
            status: data.status,
            avatar: data.avatar || defaultProfile.avatar
        });
    };
}

// ============================================================================
// 2. READ USER PRESENCE (REAL-TIME UI VIA SSE)
// ============================================================================

// Rule: if a user's status is 'Online', 'Away', or 'Playing [Game]' -> ONLINE section
// If 'Offline' -> OFFLINE section with dimmed opacity (0.5)
function isOnlinePresence(status) {
    if (!status) return false;
    const s = String(status).trim();
    return s === 'Online' || s === 'Away' || s.startsWith('Playing');
}

// Helper to resolve avatar URL from PocketBase record or external link
function getPocketBaseAvatarUrl(user) {
    if (!user || !user.avatar) return defaultProfile.avatar;
    if (typeof user.avatar === 'string' && (user.avatar.startsWith('http://') || user.avatar.startsWith('https://'))) {
        return user.avatar;
    }
    return `${pb.baseUrl}/api/files/users/${user.id}/${user.avatar}`;
}

// Create Card HTML for a user
function createFriendCardHTML(user, dotClass, isOffline) {
    const isPlaying = typeof user.status === 'string' && user.status.startsWith('Playing');
    const statusText = user.lastSeen && isOffline && user.status === 'Offline'
        ? `Offline • ${user.lastSeen}`
        : (user.status || (isOffline ? 'Offline' : 'Online'));

    const userName = escapeHtml(user.name || user.username || 'Gamer');
    const avatarUrl = escapeHtml(getPocketBaseAvatarUrl(user));
    const cardId = `friend-card-${user.id}`;

    return `
        <div class="friend-item ${isOffline ? 'is-offline' : ''}" 
             id="${cardId}" 
             data-user-id="${escapeHtml(user.id)}" 
             ${isOffline ? 'style="opacity: 0.5;"' : ''}
             onclick="openDirectMessage('${userName}', '${escapeHtml(user.status || '')}', '${avatarUrl}')">
            <div class="friend-avatar-wrap">
                <img src="${avatarUrl}" alt="${userName}" class="friend-avatar-img">
                <span class="friend-status-dot ${dotClass}"></span>
            </div>
            <div class="friend-info">
                <div class="friend-name-row">
                    <span class="friend-name">${userName}</span>
                </div>
                <span class="friend-status-desc ${isPlaying ? 'is-playing' : ''}">${escapeHtml(statusText)}</span>
            </div>
            <div class="friend-quick-actions">
                ${!isOffline ? `
                    <button class="btn-friend-action" title="Invite to Party" onclick="event.stopPropagation(); showNotificationToast('Invited ${userName} to your party!')">
                        <i class="fa-solid fa-user-plus"></i>
                    </button>
                ` : ''}
                <button class="btn-friend-action" title="Direct Message" onclick="event.stopPropagation(); openDirectMessage('${userName}', '${escapeHtml(user.status || '')}', '${avatarUrl}')">
                    <i class="fa-solid fa-message"></i>
                </button>
            </div>
        </div>
    `;
}

// Update the badge counters above ONLINE and OFFLINE categories
function updatePresenceCounters() {
    const onlineContainer = document.getElementById('friendsList-online');
    const offlineContainer = document.getElementById('friendsList-offline');
    const onlineCountEl = document.getElementById('onlineFriendsCount');
    const offlineCountEl = document.getElementById('offlineFriendsCount');

    if (onlineContainer && onlineCountEl) {
        const count = onlineContainer.querySelectorAll('.friend-item').length;
        onlineCountEl.innerText = count;
    }
    if (offlineContainer && offlineCountEl) {
        const count = offlineContainer.querySelectorAll('.friend-item').length;
        offlineCountEl.innerText = count;
    }

    // Keep global online counter in sync
    updateGlobalOnlineCounter();
}

// Initial render of all users into the sidebar
function renderUsersIntoSidebar(users) {
    const onlineContainer = document.getElementById('friendsList-online');
    const offlineContainer = document.getElementById('friendsList-offline');
    if (!onlineContainer || !offlineContainer) return;

    onlineContainer.innerHTML = '';
    offlineContainer.innerHTML = '';

    users.forEach(user => {
        // If a user's status is 'Online', 'Away', or 'Playing [Game]' -> inject into ONLINE container
        // If 'Offline' -> inject into OFFLINE container with dimmed opacity (0.5)
        const isOnline = isOnlinePresence(user.status);
        const targetContainer = isOnline ? onlineContainer : offlineContainer;

        const isPlaying = typeof user.status === 'string' && user.status.startsWith('Playing');
        let dotClass = 'dot-online';
        if (isPlaying) {
            dotClass = 'dot-ingame';
        } else if (user.status === 'Away') {
            dotClass = 'dot-away';
        } else if (!isOnline) {
            dotClass = 'dot-offline';
        }

        const cardHTML = createFriendCardHTML(user, dotClass, !isOnline);
        targetContainer.insertAdjacentHTML('beforeend', cardHTML);

        const card = document.getElementById(`friend-card-${user.id}`);
        if (card && !isOnline) {
            card.style.opacity = '0.5';
        }
    });

    updatePresenceCounters();
}

// Real-Time SSE User Update Handler:
// Whenever a user's status updates (e.action === 'update'), dynamically locate
// their profile card in the DOM and move it to the correct section (Online or Offline) without refreshing the page.
export function handleUserPresenceUpdate(user) {
    if (!user || !user.id) return;

    const onlineContainer = document.getElementById('friendsList-online');
    const offlineContainer = document.getElementById('friendsList-offline');
    if (!onlineContainer || !offlineContainer) return;

    const isOnline = isOnlinePresence(user.status);
    const targetContainer = isOnline ? onlineContainer : offlineContainer;

    // Dynamically locate their profile card in the DOM by element ID
    let card = document.getElementById(`friend-card-${user.id}`);

    if (card) {
        // 1. Update status description text
        const descEl = card.querySelector('.friend-status-desc');
        const isPlaying = typeof user.status === 'string' && user.status.startsWith('Playing');
        if (descEl) {
            descEl.innerText = user.status || (isOnline ? 'Online' : 'Offline');
            if (isPlaying) {
                descEl.classList.add('is-playing');
            } else {
                descEl.classList.remove('is-playing');
            }
        }

        // 2. Update status dot styling
        const dotEl = card.querySelector('.friend-status-dot');
        if (dotEl) {
            dotEl.className = 'friend-status-dot';
            if (isPlaying) {
                dotEl.classList.add('dot-ingame');
            } else if (user.status === 'Away') {
                dotEl.classList.add('dot-away');
            } else if (!isOnline) {
                dotEl.classList.add('dot-offline');
            } else {
                dotEl.classList.add('dot-online');
            }
        }

        // 3. Update username and avatar if modified
        const nameEl = card.querySelector('.friend-name');
        if (nameEl && (user.name || user.username)) {
            nameEl.innerText = user.name || user.username;
        }

        const avatarEl = card.querySelector('.friend-avatar-img');
        if (avatarEl && user.avatar) {
            avatarEl.src = getPocketBaseAvatarUrl(user);
        }

        // 4. Update offline visual attributes (dimmed opacity 0.5)
        if (isOnline) {
            card.classList.remove('is-offline');
            card.style.opacity = '1';
        } else {
            card.classList.add('is-offline');
            card.style.opacity = '0.5';
        }

        // 5. Move card to the correct section (Online or Offline) without refreshing the page!
        if (card.parentElement !== targetContainer) {
            targetContainer.appendChild(card);
        }
    } else {
        // If not in DOM yet (e.g., new user registered), inject into target container
        const isPlaying = typeof user.status === 'string' && user.status.startsWith('Playing');
        let dotClass = 'dot-online';
        if (isPlaying) dotClass = 'dot-ingame';
        else if (user.status === 'Away') dotClass = 'dot-away';
        else if (!isOnline) dotClass = 'dot-offline';

        const cardHTML = createFriendCardHTML(user, dotClass, !isOnline);
        targetContainer.insertAdjacentHTML('beforeend', cardHTML);
        const newCard = document.getElementById(`friend-card-${user.id}`);
        if (newCard && !isOnline) {
            newCard.style.opacity = '0.5';
        }
    }

    // Sync in-memory cache
    const idx = cachedPresenceUsers.findIndex(u => u.id === user.id);
    if (idx !== -1) {
        cachedPresenceUsers[idx] = { ...cachedPresenceUsers[idx], ...user };
    } else {
        cachedPresenceUsers.push(user);
    }

    // Update active counters & topbar global counter
    updatePresenceCounters();
    updateGlobalOnlineCounter();
}
window.handleUserPresenceUpdate = handleUserPresenceUpdate;

// Delete handler for SSE 'delete' event
export function handleUserPresenceDelete(user) {
    const card = document.getElementById(`friend-card-${user.id}`);
    if (card) {
        card.remove();
    }
    cachedPresenceUsers = cachedPresenceUsers.filter(u => u.id !== user.id);
    updatePresenceCounters();
    updateGlobalOnlineCounter();
}

// PocketBase Presence Initialization Function:
// 1. Fetches initial list using pb.collection('users').getFullList()
// 2. Subscribes to real-time events using pb.collection('users').subscribe('*', ...)
let presenceSubscribed = false;
export async function initPocketBasePresence() {
    console.log('[PocketBase] Initializing real-time presence system...');
    let users = [];

    // Step 1: Fetch initial list of all users from PocketBase
    try {
        users = await pb.collection('users').getFullList({
            sort: '-created'
        });
        cachedPresenceUsers = users;
        console.log(`[PocketBase] Successfully fetched ${users.length} users from server.`);
    } catch (err) {
        console.warn('[PocketBase] Server connection unavailable, initializing fallback roster:', err);
        users = mockSocialUsers;
        cachedPresenceUsers = mockSocialUsers;
    }

    // Render users into the sidebar
    renderUsersIntoSidebar(users);

    // Calculate initial dynamic online counter
    updateGlobalOnlineCounter(users);

    // Step 2: Initialize real-time listener: pb.collection('users').subscribe('*', function (e) { ... })
    if (presenceSubscribed) return;
    try {
        await pb.collection('users').subscribe('*', function (e) {
            presenceSubscribed = true;
            console.log('[PocketBase SSE Event]', e.action, e.record);

            if (e.action === 'update') {
                handleUserPresenceUpdate(e.record);
            } else if (e.action === 'create') {
                handleUserPresenceUpdate(e.record);
            } else if (e.action === 'delete') {
                handleUserPresenceDelete(e.record);
            }
        });
        console.log('[PocketBase] Real-time SSE subscription established for users collection (*)');
    } catch (err) {
        console.warn('[PocketBase] Real-time SSE subscription error:', err);
    }
}
window.initPocketBasePresence = initPocketBasePresence;

// Developer simulation helper: allows live testing of SSE events in console/UI
window.simulatePocketBasePresenceUpdate = function(userId, newStatus) {
    const existing = cachedPresenceUsers.find(u => u.id === userId) || { id: userId, name: `User_${userId}` };
    existing.status = newStatus;
    handleUserPresenceUpdate(existing);
    updateGlobalOnlineCounter();
    showNotificationToast(`[PocketBase SSE] Simulated update: User "${existing.name || userId}" is now ${newStatus}`);
};

// Global renderSocialSidebar wrapper
window.renderSocialSidebar = function(searchTerm = '') {
    renderUsersIntoSidebar(cachedPresenceUsers.length > 0 ? cachedPresenceUsers : mockSocialUsers);
    if (searchTerm) filterFriends(searchTerm);
};

function escapeHtml(str) {
    if (!str) return '';
    return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}

window.toggleFriendCategory = function(category) {
    const list = document.getElementById(`friendsList-${category}`);
    const chevron = document.getElementById(`chevron-${category}`);
    if (!list) return;

    if (list.classList.contains('collapsed')) {
        list.classList.remove('collapsed');
        if (chevron) chevron.style.transform = 'rotate(0deg)';
    } else {
        list.classList.add('collapsed');
        if (chevron) chevron.style.transform = 'rotate(-90deg)';
    }
};

window.filterFriends = function(queryText) {
    const term = (queryText || '').toLowerCase().trim();
    const cards = document.querySelectorAll('.friend-item');
    cards.forEach(card => {
        const name = (card.querySelector('.friend-name')?.innerText || '').toLowerCase();
        const status = (card.querySelector('.friend-status-desc')?.innerText || '').toLowerCase();
        if (!term || name.includes(term) || status.includes(term)) {
            card.style.display = 'flex';
        } else {
            card.style.display = 'none';
        }
    });
};

// ============================================================================
// 1-ON-1 DIRECT MESSAGING (POCKETBASE REAL-TIME SUBSCRIPTION)
// ============================================================================

let activeDmTarget = null; // { id, name, status, avatar }
let directMessagesCache = [];
let dmSubscriptionActive = false;
let lastViewedProfileUser = null;

// Quick DM chips helper
window.insertQuickDm = function(phrase) {
    const input = document.getElementById('dmInput');
    if (input) {
        input.value = phrase;
        input.focus();
    }
};

window.openProfileFromDm = function() {
    if (!activeDmTarget || !activeDmTarget.id) return;
    bootstrap.Modal.getInstance(document.getElementById('dmModal'))?.hide();
    openPublicProfile(activeDmTarget.id);
};

window.openDmFromPublicProfile = function() {
    if (!lastViewedProfileUser) return;
    bootstrap.Modal.getInstance(document.getElementById('publicProfileModal'))?.hide();
    const uid = lastViewedProfileUser.id || lastViewedProfileUser.uid || 'sample';
    const name = lastViewedProfileUser.name || lastViewedProfileUser.username || 'Gamer';
    const status = lastViewedProfileUser.status || 'Online';
    const avatar = getPocketBaseAvatarUrl(lastViewedProfileUser) || lastViewedProfileUser.avatar || defaultProfile.avatar;
    openDirectMessage(uid, name, status, avatar);
};

function formatMessageTime(dateStr) {
    try {
        const d = new Date(dateStr);
        if (isNaN(d.getTime())) return 'Just now';
        return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch(e) {
        return 'Just now';
    }
}

function renderDmEmptyState(friendName) {
    const historyEl = document.getElementById('dmHistory');
    if (!historyEl) return;
    historyEl.innerHTML = `
        <div class="dm-empty-state">
          <i class="fa-solid fa-comments text-purple fs-2 mb-2 d-block opacity-75"></i>
          <h6 class="text-white fw-bold mb-1">Direct Comms with ${escapeHtml(friendName)}</h6>
          <p class="small text-secondary mb-0">Messages are synced live across devices via PocketBase SSE. Say hello or invite them to squad up!</p>
        </div>
    `;
}

function renderDmHistory(messages) {
    const historyEl = document.getElementById('dmHistory');
    if (!historyEl) return;

    const myId = currentUser ? currentUser.id : ('guest_' + localTabId);
    let html = '';

    messages.forEach(msg => {
        const isMe = (msg.sender_id === myId || (currentUser && msg.sender_id === currentUser.id));
        const timeStr = msg.created ? formatMessageTime(msg.created) : 'Just now';
        const senderName = escapeHtml(msg.sender_name || (isMe ? 'You' : (activeDmTarget?.name || 'Friend')));

        if (isMe) {
            html += `
                <div class="dm-bubble-row me">
                  <div class="chat-bubble right mb-0">${escapeHtml(msg.text)}</div>
                  <span class="dm-bubble-time">${timeStr}</span>
                </div>
            `;
        } else {
            html += `
                <div class="dm-bubble-row them">
                  <div class="chat-bubble left mb-0">
                    <span class="chat-sender-name">${senderName}</span>
                    ${escapeHtml(msg.text)}
                  </div>
                  <span class="dm-bubble-time">${timeStr}</span>
                </div>
            `;
        }
    });

    historyEl.innerHTML = html;
    historyEl.scrollTop = historyEl.scrollHeight;
}

function appendIncomingMessageBubble(msg) {
    const historyEl = document.getElementById('dmHistory');
    if (!historyEl) return;

    if (historyEl.querySelector('.dm-empty-state') || historyEl.querySelector('.spinner-border')) {
        historyEl.innerHTML = '';
    }

    const timeStr = formatMessageTime(msg.created || new Date());
    const senderName = escapeHtml(msg.sender_name || (activeDmTarget?.name || 'Gamer'));

    historyEl.insertAdjacentHTML('beforeend', `
        <div class="dm-bubble-row them">
          <div class="chat-bubble left mb-0">
            <span class="chat-sender-name">${senderName}</span>
            ${escapeHtml(msg.text)}
          </div>
          <span class="dm-bubble-time">${timeStr}</span>
        </div>
    `);

    historyEl.scrollTop = historyEl.scrollHeight;
}

async function loadDirectMessageHistory(targetId, friendName, avatar) {
    const historyEl = document.getElementById('dmHistory');
    if (!historyEl) return;

    const myId = currentUser ? currentUser.id : ('guest_' + localTabId);

    try {
        let messages = [];
        const filterStr = `(sender_id = "${myId}" && receiver_id = "${targetId}") || (sender_id = "${targetId}" && receiver_id = "${myId}")`;
        
        try {
            messages = await pb.collection('direct_messages').getFullList({
                filter: filterStr,
                sort: 'created'
            });
        } catch (pbErr) {
            console.warn("[PocketBase DMs] Filter query fallback:", pbErr);
            const allDms = await pb.collection('direct_messages').getList(1, 50, { sort: '-created' });
            messages = (allDms.items || []).filter(m => 
                (m.sender_id === myId && m.receiver_id === targetId) ||
                (m.sender_id === targetId && m.receiver_id === myId)
            ).reverse();
        }

        directMessagesCache = messages || [];

        if (directMessagesCache.length === 0) {
            renderDmEmptyState(friendName);
        } else {
            renderDmHistory(directMessagesCache);
        }
    } catch (err) {
        console.warn("[PocketBase DMs] Load history fallback:", err);
        renderDmEmptyState(friendName);
    }
}

window.openDirectMessage = async function(arg1, arg2, arg3, arg4) {
    let targetId, friendName, status, avatar;

    if (arg4 !== undefined) {
        targetId = String(arg1);
        friendName = String(arg2 || 'Gamer');
        status = String(arg3 || 'Online');
        avatar = arg4 || defaultProfile.avatar;
    } else {
        friendName = String(arg1 || 'Gamer');
        status = String(arg2 || 'Online');
        avatar = arg3 || defaultProfile.avatar;
        const matched = allUsersCache.find(u => (u.name === friendName || u.username === friendName)) ||
                        cachedPresenceUsers.find(u => (u.name === friendName || u.username === friendName)) ||
                        mockSocialUsers.find(u => u.name === friendName);
        targetId = matched ? (matched.id || matched.uid) : ('user_' + friendName.toLowerCase().replace(/[^a-z0-9]/g, ''));
    }

    activeDmTarget = {
        id: targetId,
        name: friendName,
        status: status,
        avatar: avatar
    };

    const nameEl = document.getElementById('dmFriendName');
    const statusEl = document.getElementById('dmFriendStatus');
    const statusDotEl = document.getElementById('dmFriendStatusDot');
    const avatarEl = document.getElementById('dmFriendAvatar');
    const historyEl = document.getElementById('dmHistory');

    if (nameEl) nameEl.innerText = friendName;
    if (statusEl) statusEl.innerText = status;
    if (statusDotEl) {
        statusDotEl.className = 'position-absolute bottom-0 end-0 rounded-circle border border-dark ' + 
            (status === 'Offline' ? 'bg-secondary' : (status === 'Away' ? 'bg-warning' : 'bg-success'));
    }
    if (avatarEl) {
        avatarEl.src = avatar;
        avatarEl.onerror = () => { avatarEl.src = defaultProfile.avatar; };
    }

    if (historyEl) {
        historyEl.innerHTML = `
            <div class="text-center py-4 text-secondary small">
              <div class="spinner-border spinner-border-sm text-purple mb-2"></div>
              <div>Syncing live whisper history...</div>
            </div>
        `;
    }

    const modalEl = document.getElementById('dmModal');
    if (modalEl) {
        const modalInstance = bootstrap.Modal.getInstance(modalEl) || new bootstrap.Modal(modalEl);
        modalInstance.show();
    }

    initDirectMessagesSync();
    await loadDirectMessageHistory(targetId, friendName, avatar);
};

const mockRepliesByPhrase = [
    "Yo! Down to squad up right after this match.",
    "Nice! What's your primary role? I usually fill Controller or Initiator.",
    "Add me on Discord, let's hop into voice comms!",
    "Let's lock in! Sending you a lobby invite in a second.",
    "Awesome play earlier! Definitely grinding for Immortal tonight.",
    "Got it! Drop your Riot tag and let's duo queue."
];

function triggerMockGamerReply(botId, botName, botAvatar, recipientId, recipientName, recipientAvatar, userText) {
    setTimeout(async () => {
        let replyText = mockRepliesByPhrase[Math.floor(Math.random() * mockRepliesByPhrase.length)];
        const lower = userText.toLowerCase();
        if (lower.includes('rank')) {
            replyText = "Currently Ascendant 2, pushing for Immortal 1 before season reset!";
        } else if (lower.includes('discord')) {
            replyText = `Add me: ${botName.toLowerCase().replace(/[^a-z0-9]/g, '')}#9981`;
        } else if (lower.includes('squad') || lower.includes('+1')) {
            replyText = "I'm in! Let me finish this Swiftplay and I'll jump right in.";
        }

        try {
            await pb.collection('direct_messages').create({
                sender_id: botId,
                sender_name: botName,
                sender_avatar: botAvatar,
                receiver_id: recipientId,
                receiver_name: recipientName,
                receiver_avatar: recipientAvatar,
                text: replyText,
                read: false
            });
        } catch (e) {
            if (activeDmTarget && activeDmTarget.id === botId) {
                appendIncomingMessageBubble({
                    sender_id: botId,
                    sender_name: botName,
                    sender_avatar: botAvatar,
                    text: replyText,
                    created: new Date().toISOString()
                });
                playNotificationSound();
            }
        }
    }, 1500);
}

window.sendDirectMessage = async function(e) {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();

    const input = document.getElementById('dmInput');
    if (!input) return;
    const text = input.value.trim();
    if (!text) return;

    if (!activeDmTarget || !activeDmTarget.id) {
        showNotificationToast("Select a gamer to message first!");
        return;
    }

    input.value = "";
    input.focus();

    const myId = currentUser ? currentUser.id : ('guest_' + localTabId);
    const myName = currentUser ? (currentUser.name || currentUser.username || defaultProfile.name) : defaultProfile.name;
    const myAvatar = currentUser ? getPocketBaseAvatarUrl(currentUser) : defaultProfile.avatar;

    const targetId = activeDmTarget.id;
    const targetName = activeDmTarget.name;
    const targetAvatar = activeDmTarget.avatar;

    // Optimistic DOM append
    const historyEl = document.getElementById('dmHistory');
    if (historyEl) {
        if (historyEl.querySelector('.dm-empty-state')) {
            historyEl.innerHTML = '';
        }
        const nowTime = formatMessageTime(new Date());
        historyEl.insertAdjacentHTML('beforeend', `
            <div class="dm-bubble-row me">
              <div class="chat-bubble right mb-0">${escapeHtml(text)}</div>
              <span class="dm-bubble-time">${nowTime}</span>
            </div>
        `);
        historyEl.scrollTop = historyEl.scrollHeight;
    }

    try {
        await pb.collection('direct_messages').create({
            sender_id: myId,
            sender_name: myName,
            sender_avatar: myAvatar,
            receiver_id: targetId,
            receiver_name: targetName,
            receiver_avatar: targetAvatar,
            text: text,
            read: false
        });
    } catch (err) {
        console.warn("[PocketBase DMs] Send error, message rendered locally:", err);
    }

    const isMockTarget = targetId.startsWith('mock_') || targetId.startsWith('u') || targetId.startsWith('user_') || targetId.startsWith('sample');
    if (isMockTarget || !currentUser) {
        triggerMockGamerReply(targetId, targetName, targetAvatar, myId, myName, myAvatar, text);
    }
};

export async function initDirectMessagesSync() {
    if (dmSubscriptionActive) return;

    try {
        await pb.collection('direct_messages').subscribe('*', function(e) {
            console.log("[PocketBase DMs SSE]", e.action, e.record);
            if (e.action !== 'create' || !e.record) return;

            const myId = currentUser ? currentUser.id : ('guest_' + localTabId);
            const msg = e.record;

            if (msg.sender_id === myId) {
                return;
            }

            if (msg.receiver_id === myId || (currentUser && msg.receiver_id === currentUser.id)) {
                const isCurrentlyChattingWithSender = activeDmTarget && activeDmTarget.id === msg.sender_id;
                const modalEl = document.getElementById('dmModal');
                const isModalOpen = modalEl && modalEl.classList.contains('show');

                if (isCurrentlyChattingWithSender && isModalOpen) {
                    appendIncomingMessageBubble(msg);
                    playNotificationSound();
                } else {
                    playNotificationSound();
                    showNotificationToast(`Whisper from ${msg.sender_name || 'Gamer'}: "${msg.text}"`);
                }
            }
        });
        dmSubscriptionActive = true;
        console.log("[PocketBase] Subscribed to real-time direct_messages collection (*)");
    } catch (subErr) {
        console.warn("[PocketBase DMs SSE] Subscription error:", subErr);
    }
}
window.initDirectMessagesSync = initDirectMessagesSync;

window.promptAddFriend = function() {
    const friendTag = prompt("Enter Gamer Tag (e.g., Jett_Duelist#NA1):");
    if (friendTag && friendTag.trim()) {
        showNotificationToast(`Friend request sent to ${friendTag.trim()}!`);
    }
};

// ============================================================================
// ============================================================================
// LIVE SQUAD WEBRTC VOICE COMMS ENGINE (P2P + POCKETBASE SIGNALING)
// ============================================================================

const RTC_CONFIG = {
    iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
        { urls: 'stun:stun2.l.google.com:19302' }
    ]
};

const VoiceState = {
    activeChannel: null, // e.g. 'Valorant'
    rawStream: null,
    localStream: null,
    filterContext: null,
    audioContext: null,
    analyser: null,
    speakingInterval: null,
    isMuted: false,
    isDeafened: false,
    isSpeaking: false,
    pttActive: false,
    peers: new Map(), // peerId -> { pc, audioEl, name, isSpeaking, iceQueue }
    activeParticipantIds: new Set(),
    unsubscribeSSE: null
};

// Tune Opus codec in WebRTC SDP for crystal-clear voice comms (mono, DTX silence suppression, FEC error recovery)
function tuneOpusAudioSDP(sdp) {
    if (!sdp || typeof sdp !== 'string') return sdp;
    const lines = sdp.split('\r\n');
    let opusPt = null;

    for (const line of lines) {
        const m = line.match(/^a=rtpmap:(\d+)\s+opus\/48000/i);
        if (m) {
            opusPt = m[1];
            break;
        }
    }
    if (!opusPt) return sdp;

    let hasFmtp = false;
    const newLines = lines.map(line => {
        if (line.startsWith(`a=fmtp:${opusPt} `)) {
            hasFmtp = true;
            return `a=fmtp:${opusPt} minptime=10;useinbandfec=1;usedtx=1;stereo=0;sprop-stereo=0;maxaveragebitrate=32000;cbr=0`;
        }
        return line;
    });

    if (!hasFmtp) {
        const idx = newLines.findIndex(l => l.startsWith(`a=rtpmap:${opusPt}`));
        if (idx !== -1) {
            newLines.splice(idx + 1, 0, `a=fmtp:${opusPt} minptime=10;useinbandfec=1;usedtx=1;stereo=0;sprop-stereo=0;maxaveragebitrate=32000;cbr=0`);
        }
    }

    return newLines.join('\r\n');
}

// Studio-grade DSP Audio Filter Graph: Cuts fan hum, high-pitch hiss, and normalizes loud/soft voices
function createFilteredVoiceStream(rawStream) {
    try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return rawStream;
        const ctx = new AudioCtx({ sampleRate: 48000 });
        const source = ctx.createMediaStreamSource(rawStream);

        // 1. High-pass filter at 85Hz: eliminates computer chassis rumble, desk thumping, and AC electrical hum
        const highpass = ctx.createBiquadFilter();
        highpass.type = 'highpass';
        highpass.frequency.setValueAtTime(85, ctx.currentTime);

        // 2. Low-pass filter at 7500Hz: cuts out ultrasonic screeching, high-pitch fan whine, and hiss
        const lowpass = ctx.createBiquadFilter();
        lowpass.type = 'lowpass';
        lowpass.frequency.setValueAtTime(7500, ctx.currentTime);

        // 3. Dynamics Compressor: prevents microphone distortion when speaking loud, balances whisper levels
        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.setValueAtTime(-28, ctx.currentTime);
        compressor.knee.setValueAtTime(15, ctx.currentTime);
        compressor.ratio.setValueAtTime(4, ctx.currentTime);
        compressor.attack.setValueAtTime(0.005, ctx.currentTime);
        compressor.release.setValueAtTime(0.15, ctx.currentTime);

        const dest = ctx.createMediaStreamDestination();

        source.connect(highpass);
        highpass.connect(lowpass);
        lowpass.connect(compressor);
        compressor.connect(dest);

        VoiceState.filterContext = ctx;
        return dest.stream;
    } catch(err) {
        console.warn('[VoiceComms] Filter graph fallback to raw stream:', err);
        return rawStream;
    }
}

// Play short soft Web Audio chime on connect/disconnect
function playVoiceTone(type = 'connect') {
    try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);
        if (type === 'connect') {
            osc.frequency.setValueAtTime(440, ctx.currentTime);
            osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.15);
            gain.gain.setValueAtTime(0.12, ctx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.15);
            osc.start();
            osc.stop(ctx.currentTime + 0.16);
        } else {
            osc.frequency.setValueAtTime(660, ctx.currentTime);
            osc.frequency.exponentialRampToValueAtTime(330, ctx.currentTime + 0.15);
            gain.gain.setValueAtTime(0.12, ctx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.15);
            osc.start();
            osc.stop(ctx.currentTime + 0.16);
        }
    } catch(e) {}
}

function getVoiceCurrentUserId() {
    return (currentUser && (currentUser.id || currentUser.uid)) || (pb && pb.authStore.model ? pb.authStore.model.id : 'anon_' + Math.random().toString(36).substring(2, 9));
}
function getVoiceCurrentUserName() {
    return (currentUser && (currentUser.name || currentUser.username || currentUser.displayName)) || defaultProfile.name;
}
function getVoiceCurrentUserAvatar() {
    return (currentUser && (getPocketBaseAvatarUrl(currentUser) || currentUser.photoURL)) || defaultProfile.avatar;
}

// Send signaling record via PocketBase
async function sendVoiceSignal(type, payload = {}, targetId = '') {
    if (!pb || !VoiceState.activeChannel) return;
    try {
        await pb.collection('voice_signals').create({
            channel: VoiceState.activeChannel,
            sender_id: getVoiceCurrentUserId(),
            sender_name: getVoiceCurrentUserName(),
            sender_avatar: getVoiceCurrentUserAvatar(),
            target_id: targetId || '',
            type: type,
            payload: JSON.stringify(payload)
        });
    } catch(err) {
        console.warn('[VoiceComms] Failed to send signal:', type, err);
    }
}

// Main Join Voice Channel
window.joinVoiceChannel = async function(channelName = (currentGame || 'Valorant')) {
    if (VoiceState.activeChannel === channelName) {
        showNotificationToast(`Already in ${channelName} voice comms`);
        return;
    }

    // Leave any previous channel
    if (VoiceState.activeChannel) {
        await window.leaveVoiceChannel(false);
    }

    showNotificationToast(`Connecting to ${channelName} Squad Voice...`);

    try {
        // Request microphone stream with advanced acoustic cancellation & noise filtering
        let rawStream = null;
        let stream = null;
        try {
            rawStream = await navigator.mediaDevices.getUserMedia({
                audio: {
                    echoCancellation: true,
                    noiseSuppression: true,
                    autoGainControl: true,
                    channelCount: 1,
                    sampleRate: 48000,
                    googEchoCancellation: true,
                    googAutoGainControl: true,
                    googNoiseSuppression: true,
                    googHighpassFilter: true,
                    googTypingNoiseDetection: true
                },
                video: false
            });
            stream = createFilteredVoiceStream(rawStream);
        } catch(micErr) {
            console.warn('[VoiceComms] Microphone access error:', micErr);
            stream = createSimulatedAudioStream();
            showNotificationToast("Microphone muted / using simulated comms channel");
        }

        VoiceState.rawStream = rawStream;
        VoiceState.localStream = stream;
        VoiceState.activeChannel = channelName;
        VoiceState.isMuted = false;
        VoiceState.isDeafened = false;
        VoiceState.activeParticipantIds.clear();
        VoiceState.activeParticipantIds.add(getVoiceCurrentUserId());

        // Setup local audio analyser for VU meter and speaking indicator
        startLocalSpeakingDetection(stream);

        // Subscribe to PocketBase voice_signals SSE
        await initVoiceSignalingSubscription(channelName);

        // Broadcast join signal
        await sendVoiceSignal('join', { timestamp: Date.now() });

        playVoiceTone('connect');
        showNotificationToast(`Connected to ${channelName} Squad Voice Comms!`);
        updateVoiceRoomUI();

        // Refresh player list to show our connected status
        if (typeof currentGame !== 'undefined' && currentGame === channelName) {
            loadLobbyPlayers(channelName);
        }
    } catch(err) {
        console.error('[VoiceComms] Join failed:', err);
        showNotificationToast("Failed to connect to voice channel");
        updateVoiceRoomUI();
    }
};

// Create a silent audio stream fallback if mic denied
function createSimulatedAudioStream() {
    try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        const ctx = new AudioCtx();
        const osc = ctx.createOscillator();
        const dst = ctx.createMediaStreamDestination();
        const gain = ctx.createGain();
        gain.gain.value = 0; // silent
        osc.connect(gain);
        gain.connect(dst);
        osc.start();
        return dst.stream;
    } catch(e) {
        return new MediaStream();
    }
}

// Subscribe to PocketBase voice signals
async function initVoiceSignalingSubscription(channelName) {
    if (VoiceState.unsubscribeSSE) {
        try { VoiceState.unsubscribeSSE(); } catch(e) {}
        VoiceState.unsubscribeSSE = null;
    }

    try {
        VoiceState.unsubscribeSSE = await pb.collection('voice_signals').subscribe('*', function(e) {
            if (e.action === 'create' && e.record) {
                handleIncomingVoiceSignal(e.record);
            }
        });
    } catch(e) {
        console.warn('[VoiceComms] SSE subscription warning:', e);
    }
}

// Handle incoming WebRTC signaling records
async function handleIncomingVoiceSignal(record) {
    if (!record || record.channel !== VoiceState.activeChannel) return;
    const myId = getVoiceCurrentUserId();
    if (record.sender_id === myId) return; // Skip own signals
    if (record.target_id && record.target_id !== myId) return; // Targeted to someone else

    let payload = {};
    try { payload = JSON.parse(record.payload || '{}'); } catch(e) {}

    const senderId = record.sender_id;
    const senderName = record.sender_name || 'Squad Mate';

    switch (record.type) {
        case 'join': {
            // A new peer joined!
            VoiceState.activeParticipantIds.add(senderId);
            updateVoiceParticipantUI();
            updatePlayerVoiceBadge(senderId, true);

            // As existing member, initiate WebRTC offer to new peer
            const pc = getOrCreatePeerConnection(senderId, senderName);
            try {
                const offer = await pc.createOffer({ offerToReceiveAudio: true });
                const tunedOffer = new RTCSessionDescription({
                    type: offer.type,
                    sdp: tuneOpusAudioSDP(offer.sdp)
                });
                await pc.setLocalDescription(tunedOffer);
                await sendVoiceSignal('offer', { sdp: pc.localDescription }, senderId);
            } catch(err) {
                console.error('[VoiceComms] Failed creating offer for', senderId, err);
            }
            break;
        }

        case 'offer': {
            VoiceState.activeParticipantIds.add(senderId);
            updateVoiceParticipantUI();
            updatePlayerVoiceBadge(senderId, true);

            const pc = getOrCreatePeerConnection(senderId, senderName);
            try {
                await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
                // Flush queued ICE candidates
                const peerObj = VoiceState.peers.get(senderId);
                if (peerObj && peerObj.iceQueue && peerObj.iceQueue.length > 0) {
                    for (const cand of peerObj.iceQueue) {
                        try { await pc.addIceCandidate(new RTCIceCandidate(cand)); } catch(e) {}
                    }
                    peerObj.iceQueue = [];
                }

                const answer = await pc.createAnswer();
                const tunedAnswer = new RTCSessionDescription({
                    type: answer.type,
                    sdp: tuneOpusAudioSDP(answer.sdp)
                });
                await pc.setLocalDescription(tunedAnswer);
                await sendVoiceSignal('answer', { sdp: pc.localDescription }, senderId);
            } catch(err) {
                console.error('[VoiceComms] Failed creating answer for', senderId, err);
            }
            break;
        }

        case 'answer': {
            const peerObj = VoiceState.peers.get(senderId);
            if (peerObj && peerObj.pc) {
                try {
                    await peerObj.pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
                    if (peerObj.iceQueue && peerObj.iceQueue.length > 0) {
                        for (const cand of peerObj.iceQueue) {
                            try { await peerObj.pc.addIceCandidate(new RTCIceCandidate(cand)); } catch(e) {}
                        }
                        peerObj.iceQueue = [];
                    }
                } catch(err) {
                    console.error('[VoiceComms] Failed setting remote answer from', senderId, err);
                }
            }
            break;
        }

        case 'ice-candidate': {
            const peerObj = VoiceState.peers.get(senderId);
            if (peerObj && payload.candidate) {
                if (peerObj.pc && peerObj.pc.remoteDescription) {
                    try {
                        await peerObj.pc.addIceCandidate(new RTCIceCandidate(payload.candidate));
                    } catch(e) {}
                } else if (peerObj) {
                    peerObj.iceQueue = peerObj.iceQueue || [];
                    peerObj.iceQueue.push(payload.candidate);
                }
            }
            break;
        }

        case 'leave': {
            removePeer(senderId);
            break;
        }

        case 'speaking': {
            updateAvatarSpeakingRing(senderId, !!payload.isSpeaking);
            break;
        }
    }
}

// Get or create RTCPeerConnection for a remote peer
function getOrCreatePeerConnection(peerId, peerName) {
    if (VoiceState.peers.has(peerId)) {
        return VoiceState.peers.get(peerId).pc;
    }

    const pc = new RTCPeerConnection(RTC_CONFIG);

    // Audio element to play incoming audio
    const audioEl = new Audio();
    audioEl.autoplay = true;
    audioEl.playsInline = true;
    audioEl.muted = VoiceState.isDeafened;

    const peerObj = {
        pc: pc,
        audioEl: audioEl,
        name: peerName || 'Squad Mate',
        isSpeaking: false,
        iceQueue: []
    };
    VoiceState.peers.set(peerId, peerObj);

    // Add local tracks to send mic to peer
    if (VoiceState.localStream) {
        VoiceState.localStream.getTracks().forEach(track => {
            pc.addTrack(track, VoiceState.localStream);
        });
    }

    // ICE Candidate handler
    pc.onicecandidate = (e) => {
        if (e.candidate) {
            sendVoiceSignal('ice-candidate', { candidate: e.candidate }, peerId);
        }
    };

    // Incoming remote track handler
    pc.ontrack = (e) => {
        if (e.streams && e.streams[0]) {
            audioEl.srcObject = e.streams[0];
            audioEl.play().catch(err => console.warn('[VoiceComms] Auto-play was prevented:', err));
            setupRemoteAudioAnalyser(peerId, e.streams[0]);
        }
    };

    pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed' || pc.connectionState === 'closed') {
            removePeer(peerId);
        }
    };

    return pc;
}

// Setup remote audio analyser to trigger green speaking halo on incoming voice
function setupRemoteAudioAnalyser(peerId, stream) {
    try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);

        const dataArray = new Uint8Array(analyser.frequencyBinCount);
        let holdCount = 0;

        const checkInterval = setInterval(() => {
            if (!VoiceState.peers.has(peerId)) {
                clearInterval(checkInterval);
                try { ctx.close(); } catch(e) {}
                return;
            }
            if (VoiceState.isDeafened) {
                updateAvatarSpeakingRing(peerId, false);
                return;
            }
            analyser.getByteFrequencyData(dataArray);
            let sum = 0;
            for (let i = 0; i < dataArray.length; i++) sum += dataArray[i];
            const avg = sum / dataArray.length;

            if (avg > 14) {
                holdCount = 3;
                updateAvatarSpeakingRing(peerId, true);
            } else if (holdCount > 0) {
                holdCount--;
            } else {
                updateAvatarSpeakingRing(peerId, false);
            }
        }, 120);
    } catch(e) {}
}

// Remove disconnected peer
function removePeer(peerId) {
    const peerObj = VoiceState.peers.get(peerId);
    if (peerObj) {
        try { peerObj.pc.close(); } catch(e) {}
        try { peerObj.audioEl.srcObject = null; } catch(e) {}
        VoiceState.peers.delete(peerId);
    }
    VoiceState.activeParticipantIds.delete(peerId);
    updateAvatarSpeakingRing(peerId, false);
    updatePlayerVoiceBadge(peerId, false);
    updateVoiceParticipantUI();
}

// Disconnect / Leave Voice Channel
window.leaveVoiceChannel = async function(showToast = true) {
    if (!VoiceState.activeChannel) return;

    const prevChannel = VoiceState.activeChannel;

    // Send leave signal
    await sendVoiceSignal('leave', {});

    // Stop and cleanup local stream
    if (VoiceState.localStream) {
        VoiceState.localStream.getTracks().forEach(t => t.stop());
        VoiceState.localStream = null;
    }
    if (VoiceState.rawStream) {
        VoiceState.rawStream.getTracks().forEach(t => t.stop());
        VoiceState.rawStream = null;
    }
    if (VoiceState.filterContext) {
        try { VoiceState.filterContext.close(); } catch(e) {}
        VoiceState.filterContext = null;
    }

    // Stop speaking detection & analyser
    if (VoiceState.speakingInterval) {
        clearInterval(VoiceState.speakingInterval);
        VoiceState.speakingInterval = null;
    }
    if (VoiceState.audioContext) {
        try { VoiceState.audioContext.close(); } catch(e) {}
        VoiceState.audioContext = null;
    }

    // Close all peer connections
    VoiceState.peers.forEach((peerObj, peerId) => {
        try { peerObj.pc.close(); } catch(e) {}
        try { peerObj.audioEl.srcObject = null; } catch(e) {}
        updateAvatarSpeakingRing(peerId, false);
        updatePlayerVoiceBadge(peerId, false);
    });
    VoiceState.peers.clear();
    VoiceState.activeParticipantIds.clear();

    // Unsubscribe from SSE
    if (VoiceState.unsubscribeSSE) {
        try { VoiceState.unsubscribeSSE(); } catch(e) {}
        VoiceState.unsubscribeSSE = null;
    }

    updateAvatarSpeakingRing(getVoiceCurrentUserId(), false);
    updatePlayerVoiceBadge(getVoiceCurrentUserId(), false);
    updateLocalVoiceMeter(0);

    VoiceState.activeChannel = null;
    VoiceState.isSpeaking = false;
    VoiceState.isMuted = false;

    playVoiceTone('disconnect');
    if (showToast) showNotificationToast(`Disconnected from ${prevChannel} Voice Comms`);
    updateVoiceRoomUI();

    // Refresh lobby player list
    if (typeof currentGame !== 'undefined' && currentGame === prevChannel) {
        loadLobbyPlayers(prevChannel);
    }
};

// Toggle Voice Room (Connect / Disconnect button)
window.toggleVoiceRoom = async function() {
    const targetChannel = currentGame || 'Valorant';
    if (VoiceState.activeChannel === targetChannel) {
        await window.leaveVoiceChannel(true);
    } else {
        await window.joinVoiceChannel(targetChannel);
    }
};

window.toggleClanVoiceRoom = async function() {
    if (!window.currentClan) {
        showNotificationToast("Please select or join a clan first!");
        return;
    }
    const targetChannel = 'clan_' + window.currentClan.id;
    if (VoiceState.activeChannel === targetChannel) {
        await window.leaveVoiceChannel(true);
    } else {
        await window.joinVoiceChannel(targetChannel);
    }
};

// Local speech detection (VAD) & VU meter
function startLocalSpeakingDetection(stream) {
    try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        VoiceState.audioContext = new AudioCtx();
        const source = VoiceState.audioContext.createMediaStreamSource(stream);
        VoiceState.analyser = VoiceState.audioContext.createAnalyser();
        VoiceState.analyser.fftSize = 256;
        source.connect(VoiceState.analyser);

        const dataArray = new Uint8Array(VoiceState.analyser.frequencyBinCount);
        let holdCount = 0;

        VoiceState.speakingInterval = setInterval(() => {
            if (VoiceState.isMuted || !VoiceState.activeChannel) {
                updateLocalVoiceMeter(0);
                if (VoiceState.isSpeaking) setLocalSpeaking(false);
                return;
            }

            VoiceState.analyser.getByteFrequencyData(dataArray);
            let sum = 0;
            for (let i = 0; i < dataArray.length; i++) sum += dataArray[i];
            const avg = sum / dataArray.length;

            updateLocalVoiceMeter(avg);

            const isSpeakingNow = avg > 14;
            if (isSpeakingNow) {
                holdCount = 3;
                if (!VoiceState.isSpeaking) setLocalSpeaking(true);
            } else if (holdCount > 0) {
                holdCount--;
            } else if (VoiceState.isSpeaking) {
                setLocalSpeaking(false);
            }
        }, 100);
    } catch(e) {
        console.warn('[VoiceComms] VAD init error:', e);
    }
}

function setLocalSpeaking(isSpeaking) {
    if (VoiceState.isSpeaking === isSpeaking) return;
    VoiceState.isSpeaking = isSpeaking;
    updateAvatarSpeakingRing(getVoiceCurrentUserId(), isSpeaking);
    // Broadcast speaking state so teammates see our halo ring only when state transitions
    sendVoiceSignal('speaking', { isSpeaking: isSpeaking });
}

// Update avatar speaking pulse in lobby & clan roster
function updateAvatarSpeakingRing(userId, isSpeaking) {
    if (!userId) return;
    const avatarWrap = document.getElementById(`avatar-wrap-${userId}`);
    if (avatarWrap) {
        avatarWrap.classList.toggle('speaking-pulse', isSpeaking);
    }
    const clanAvatarWrap = document.getElementById(`clan-avatar-wrap-${userId}`);
    if (clanAvatarWrap) {
        clanAvatarWrap.classList.toggle('speaking-pulse', isSpeaking);
    }
}

function updatePlayerVoiceBadge(userId, isConnected) {
    if (!userId) return;
    const badge = document.getElementById(`voice-badge-${userId}`);
    if (badge) {
        badge.classList.toggle('d-none', !isConnected);
    }
}

// Mini VU Voice Meter
function updateLocalVoiceMeter(level) {
    const bars = [
        document.getElementById('voiceMeterBar1'),
        document.getElementById('voiceMeterBar2'),
        document.getElementById('voiceMeterBar3'),
        document.getElementById('voiceMeterBar4'),
        document.getElementById('voiceMeterBar5'),
        document.getElementById('clanVoiceMeterBar1'),
        document.getElementById('clanVoiceMeterBar2'),
        document.getElementById('clanVoiceMeterBar3'),
        document.getElementById('clanVoiceMeterBar4'),
        document.getElementById('clanVoiceMeterBar5')
    ];

    const heights = [
        Math.min(18, Math.max(4, Math.round(level * 0.4))),
        Math.min(18, Math.max(4, Math.round(level * 0.7))),
        Math.min(18, Math.max(4, Math.round(level * 1.0))),
        Math.min(18, Math.max(4, Math.round(level * 0.7))),
        Math.min(18, Math.max(4, Math.round(level * 0.4)))
    ];

    for (let i = 0; i < 5; i++) {
        const b1 = bars[i];
        const b2 = bars[i + 5];
        if (b1) {
            b1.style.height = `${heights[i]}px`;
            b1.classList.toggle('active', level > 12);
        }
        if (b2) {
            b2.style.height = `${heights[i]}px`;
            b2.classList.toggle('active', level > 12);
        }
    }
}

// Toggle Mute
window.toggleMic = function() {
    VoiceState.isMuted = !VoiceState.isMuted;
    if (VoiceState.localStream) {
        VoiceState.localStream.getAudioTracks().forEach(track => {
            track.enabled = !VoiceState.isMuted;
        });
    }
    updateMuteUI();
    showNotificationToast(VoiceState.isMuted ? "Microphone Muted" : "Microphone Active");
};

function setLocalMuteState(muted) {
    VoiceState.isMuted = muted;
    if (VoiceState.localStream) {
        VoiceState.localStream.getAudioTracks().forEach(track => {
            track.enabled = !muted;
        });
    }
    updateMuteUI();
}

function updateMuteUI() {
    const isMuted = VoiceState.isMuted;
    // Sidebar btn
    const sideBtn = document.getElementById('voiceMicBtn');
    if (sideBtn) {
        sideBtn.classList.toggle('active', isMuted);
        sideBtn.innerHTML = isMuted ? '<i class="fa-solid fa-microphone-slash text-danger"></i>' : '<i class="fa-solid fa-microphone"></i>';
    }
    // Lobby bar btn
    const lobbyBtn = document.getElementById('lobbyVoiceMicBtn');
    if (lobbyBtn) {
        lobbyBtn.classList.toggle('btn-outline-danger', isMuted);
        lobbyBtn.classList.toggle('btn-outline-secondary', !isMuted);
        lobbyBtn.innerHTML = isMuted ? '<i class="fa-solid fa-microphone-slash me-1 text-danger"></i> <span id="lobbyVoiceMicText">Unmute</span>' : '<i class="fa-solid fa-microphone me-1"></i> <span id="lobbyVoiceMicText">Mute</span>';
    }
    // Clan bar btn
    const clanMicBtn = document.getElementById('clanVoiceMicBtn');
    if (clanMicBtn) {
        clanMicBtn.classList.toggle('btn-outline-danger', isMuted);
        clanMicBtn.classList.toggle('btn-outline-secondary', !isMuted);
        clanMicBtn.innerHTML = isMuted ? '<i class="fa-solid fa-microphone-slash me-1 text-danger"></i> <span id="clanVoiceMicText">Unmute</span>' : '<i class="fa-solid fa-microphone me-1"></i> <span id="clanVoiceMicText">Mute</span>';
    }
    // Topbar headphone
    const topIcon = document.getElementById('topbarHeadphoneIcon');
    if (topIcon && isMuted) {
        topIcon.style.color = '#ef4444';
    } else if (topIcon) {
        topIcon.style.color = '';
    }
}

// Toggle Deafen
window.toggleDeafen = function() {
    VoiceState.isDeafened = !VoiceState.isDeafened;
    VoiceState.peers.forEach(peerObj => {
        if (peerObj.audioEl) {
            peerObj.audioEl.muted = VoiceState.isDeafened;
        }
    });
    updateDeafenUI();
    showNotificationToast(VoiceState.isDeafened ? "Voice Deafen Enabled (Squad Muted)" : "Voice Audio Active");
};

function updateDeafenUI() {
    const isDeafened = VoiceState.isDeafened;
    const sideBtn = document.getElementById('voiceDeafenBtn');
    if (sideBtn) {
        sideBtn.classList.toggle('active', isDeafened);
        sideBtn.innerHTML = isDeafened ? '<i class="fa-solid fa-volume-xmark text-danger"></i>' : '<i class="fa-solid fa-headphones"></i>';
    }
    const lobbyBtn = document.getElementById('lobbyVoiceDeafenBtn');
    if (lobbyBtn) {
        lobbyBtn.classList.toggle('btn-outline-danger', isDeafened);
        lobbyBtn.classList.toggle('btn-outline-secondary', !isDeafened);
        lobbyBtn.innerHTML = isDeafened ? '<i class="fa-solid fa-volume-xmark me-1 text-danger"></i> <span id="lobbyVoiceDeafenText">Undeafen</span>' : '<i class="fa-solid fa-headphones me-1"></i> <span id="lobbyVoiceDeafenText">Deafen</span>';
    }
    const clanDeafenBtn = document.getElementById('clanVoiceDeafenBtn');
    if (clanDeafenBtn) {
        clanDeafenBtn.classList.toggle('btn-outline-danger', isDeafened);
        clanDeafenBtn.classList.toggle('btn-outline-secondary', !isDeafened);
        clanDeafenBtn.innerHTML = isDeafened ? '<i class="fa-solid fa-volume-xmark me-1 text-danger"></i> <span id="clanVoiceDeafenText">Undeafen</span>' : '<i class="fa-solid fa-headphones me-1"></i> <span id="clanVoiceDeafenText">Deafen</span>';
    }
}

window.toggleVoiceMute = function() {
    window.toggleMic();
};

// Update Lobby & Sidebar UI elements for voice state
function updateVoiceRoomUI() {
    const isConnected = !!VoiceState.activeChannel;
    const channelName = VoiceState.activeChannel || (typeof currentGame !== 'undefined' ? currentGame : 'Valorant');
    
    // Lobby panel element
    const panel = document.getElementById('lobbyVoicePanel');
    const statusPill = document.getElementById('lobbyVoiceStatusPill');
    const statusText = document.getElementById('lobbyVoiceStatusText');
    const pulseDot = document.getElementById('voiceLivePulseDot');
    const toggleBtn = document.getElementById('btnToggleVoiceRoom');
    const micBtn = document.getElementById('lobbyVoiceMicBtn');
    const deafenBtn = document.getElementById('lobbyVoiceDeafenBtn');
    const meterWrap = document.getElementById('lobbyVoiceMeterWrap');
    const pttBadge = document.getElementById('pttHintBadge');

    // Sidebar status
    const sideStatusText = document.getElementById('voiceStatusText');

    if (isConnected) {
        if (panel) panel.classList.add('active-channel');
        if (statusPill) statusPill.classList.add('connected');
        if (statusText) statusText.textContent = `LIVE SQUAD COMMS: ${channelName.toUpperCase()}`;
        if (pulseDot) pulseDot.style.background = '#10b981';
        if (toggleBtn) {
            toggleBtn.className = 'btn btn-sm btn-outline-danger rounded-pill px-4 py-2 fw-bold';
            toggleBtn.style.background = '';
            toggleBtn.innerHTML = '<i class="fa-solid fa-phone-slash me-2"></i> Leave Voice';
        }
        if (micBtn) micBtn.classList.remove('d-none');
        if (deafenBtn) deafenBtn.classList.remove('d-none');
        if (meterWrap) meterWrap.classList.remove('d-none');
        if (pttBadge) pttBadge.classList.remove('d-none');
        if (sideStatusText) sideStatusText.innerHTML = `Voice: <span class="text-success fw-bold">${channelName}</span>`;
    } else {
        if (panel) panel.classList.remove('active-channel');
        if (statusPill) statusPill.classList.remove('connected');
        if (statusText) statusText.textContent = 'Voice Disconnected';
        if (pulseDot) pulseDot.style.background = '#ef4444';
        if (toggleBtn) {
            toggleBtn.className = 'btn btn-sm rounded-pill px-4 py-2 fw-bold text-white shadow-sm';
            toggleBtn.style.background = 'var(--accent-purple)';
            toggleBtn.innerHTML = `<i class="fa-solid fa-phone me-2"></i> Join ${channelName} Voice`;
        }
        if (micBtn) micBtn.classList.add('d-none');
        if (deafenBtn) deafenBtn.classList.add('d-none');
        if (meterWrap) meterWrap.classList.add('d-none');
        if (pttBadge) pttBadge.classList.add('d-none');
        if (sideStatusText) sideStatusText.textContent = 'Voice: Party Comms (Idle)';
    }

    updateClanVoiceRoomUI();
    updateVoiceParticipantUI();
    updateMuteUI();
    updateDeafenUI();
}
window.updateVoiceRoomUI = updateVoiceRoomUI;

function updateClanVoiceRoomUI() {
    const isConnected = !!VoiceState.activeChannel && VoiceState.activeChannel.startsWith('clan_');
    const clanName = (window.currentClan && window.currentClan.name) || 'Clan';
    
    const panel = document.getElementById('clanVoicePanel');
    const statusPill = document.getElementById('clanVoiceStatusPill');
    const statusText = document.getElementById('clanVoiceStatusText');
    const pulseDot = document.getElementById('clanVoiceLivePulseDot');
    const toggleBtn = document.getElementById('btnToggleClanVoiceRoom');
    const micBtn = document.getElementById('clanVoiceMicBtn');
    const deafenBtn = document.getElementById('clanVoiceDeafenBtn');
    const meterWrap = document.getElementById('clanVoiceMeterWrap');
    const pttBadge = document.getElementById('clanPttHintBadge');

    if (isConnected) {
        if (panel) panel.classList.add('active-channel');
        if (statusPill) statusPill.classList.add('connected');
        if (statusText) statusText.textContent = `LIVE CLAN VOICE: ${clanName.toUpperCase()}`;
        if (pulseDot) pulseDot.style.background = '#10b981';
        if (toggleBtn) {
            toggleBtn.className = 'btn btn-sm btn-outline-danger rounded-pill px-4 py-2 fw-bold';
            toggleBtn.style.background = '';
            toggleBtn.innerHTML = '<i class="fa-solid fa-phone-slash me-2"></i> Leave Clan Voice';
        }
        if (micBtn) micBtn.classList.remove('d-none');
        if (deafenBtn) deafenBtn.classList.remove('d-none');
        if (meterWrap) meterWrap.classList.remove('d-none');
        if (pttBadge) pttBadge.classList.remove('d-none');
    } else {
        if (panel) panel.classList.remove('active-channel');
        if (statusPill) statusPill.classList.remove('connected');
        if (statusText) statusText.textContent = 'Voice Disconnected';
        if (pulseDot) pulseDot.style.background = '#ef4444';
        if (toggleBtn) {
            toggleBtn.className = 'btn btn-sm rounded-pill px-4 py-2 fw-bold text-white shadow-sm';
            toggleBtn.style.background = 'var(--accent-purple)';
            toggleBtn.innerHTML = `<i class="fa-solid fa-phone me-2"></i> Join Clan Voice`;
        }
        if (micBtn) micBtn.classList.add('d-none');
        if (deafenBtn) deafenBtn.classList.add('d-none');
        if (meterWrap) meterWrap.classList.add('d-none');
        if (pttBadge) pttBadge.classList.add('d-none');
    }
}
window.updateClanVoiceRoomUI = updateClanVoiceRoomUI;

function updateVoiceParticipantUI() {
    const count = VoiceState.activeParticipantIds.size;
    const countEl = document.getElementById('lobbyVoiceParticipantCount');
    if (countEl) {
        countEl.innerHTML = `<i class="fa-solid fa-headset me-1 text-purple"></i> <span>${count} connected</span>`;
    }
    const clanCountEl = document.getElementById('clanVoiceParticipantCount');
    if (clanCountEl) {
        clanCountEl.innerHTML = `<i class="fa-solid fa-headset me-1 text-purple"></i> <span>${count} in voice call</span>`;
    }
}

// Push-to-Talk (Hold 'V' to talk)
if (typeof document !== 'undefined') {
    document.addEventListener('keydown', (e) => {
        if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
        if ((e.key === 'v' || e.key === 'V') && VoiceState.activeChannel && VoiceState.isMuted && !VoiceState.pttActive && !e.repeat) {
            VoiceState.pttActive = true;
            setLocalMuteState(false);
            showNotificationToast("🎙️ Push-to-Talk Active (Holding V)");
        }
    });

    document.addEventListener('keyup', (e) => {
        if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
        if ((e.key === 'v' || e.key === 'V') && VoiceState.activeChannel && VoiceState.pttActive) {
            VoiceState.pttActive = false;
            setLocalMuteState(true);
        }
    });
}

// ============================================================================
// TOAST NOTIFICATIONS
// ============================================================================
let toastTimeout = null;
window.showNotificationToast = function(msg) {
    const toast = document.getElementById('clientToast');
    const msgEl = document.getElementById('toastMessage');
    if (!toast || !msgEl) return;

    msgEl.innerText = msg;
    toast.classList.add('show');

    if (toastTimeout) clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => {
        toast.classList.remove('show');
    }, 3200);
};

// ============================================================================
// CHAT & LOBBY PLAYERS (POCKETBASE SYNC)
// ============================================================================
async function loadLobbyPlayers(gameName) {
    const container = document.getElementById('playerListContainer');
    if (!container) return;
    container.innerHTML = '<div class="text-center py-4"><div class="spinner-border text-danger"></div></div>';
    
    try {
        let players = [];
        if (pb) {
            try {
                // Query PocketBase users matching gameName in games
                players = await pb.collection('users').getFullList({
                    filter: `games ~ "${gameName}"`,
                    sort: '-updated'
                });
            } catch (err) {
                // If filter fails, fetch all and filter in-memory
                const allUsers = await pb.collection('users').getFullList({ sort: '-created' });
                players = allUsers.filter(u => {
                    if (Array.isArray(u.games)) return u.games.includes(gameName);
                    if (typeof u.games === 'string') return u.games.toLowerCase().includes(gameName.toLowerCase());
                    return false;
                });
            }
        }

        if (!players || players.length < 3) {
            players = (players || []).concat(getMockLobbyPlayers(gameName));
        }
        renderLobbyPlayers(players);
    } catch(e) { 
        console.error("Lobby players error:", e);
        renderLobbyPlayers(getMockLobbyPlayers(gameName));
    }
}

function renderLobbyPlayers(players) {
    const container = document.getElementById('playerListContainer');
    if (!container) return;
    container.innerHTML = "";
    
    const myId = getVoiceCurrentUserId();
    const isMeConnected = !!VoiceState.activeChannel;

    players.forEach(p => {
        const avatar = getPocketBaseAvatarUrl(p) || p.avatar || "https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=100&auto=format&fit=crop&q=80";
        const name = p.name || p.username || "Agent";
        const rank = p.rank || "Ascendant";
        const status = p.status || "In Channel";
        const uid = p.id || p.uid || 'sample';
        const isSelf = isCurrentLoggedInUser(p) || uid === myId;
        const isVoiceConnected = isSelf ? isMeConnected : VoiceState.activeParticipantIds.has(uid);

        container.innerHTML += `
            <div class="player-row-card" id="player-row-${escapeHtml(uid)}" onclick="openPublicProfile('${escapeHtml(uid)}')">
                <div class="d-flex align-items-center gap-3">
                    <div class="player-avatar-wrap" id="avatar-wrap-${escapeHtml(uid)}">
                        <img src="${escapeHtml(avatar)}" class="rounded-circle border border-danger player-avatar-img" width="40" height="40" style="object-fit:cover;">
                    </div>
                    <div>
                        <div class="fw-bold text-white fs-6 d-flex align-items-center gap-2">
                            <span>${escapeHtml(name)} ${isSelf ? '<span class="text-secondary small">(You)</span>' : ''}</span>
                            <span class="badge voice-badge-connected ${isVoiceConnected ? '' : 'd-none'}" id="voice-badge-${escapeHtml(uid)}" style="font-size: 0.65rem; background: rgba(16, 185, 129, 0.15); color: #10b981; border: 1px solid rgba(16, 185, 129, 0.3);">
                                <i class="fa-solid fa-microphone-lines me-1"></i> Voice
                            </span>
                        </div>
                        <small class="text-secondary">${escapeHtml(rank)} • <span class="text-success">${escapeHtml(status)}</span></small>
                    </div>
                </div>
                <div class="d-flex align-items-center gap-2">
                    ${!isSelf ? `
                        <button class="btn btn-sm btn-outline-danger rounded-pill px-3" onclick="event.stopPropagation(); openDirectMessage('${escapeHtml(uid)}', '${escapeHtml(name)}', '${escapeHtml(status)}', '${escapeHtml(avatar)}')">
                            <i class="fa-solid fa-comment-dots me-1"></i> Whisper
                        </button>
                    ` : `
                        <span class="badge bg-dark border border-secondary text-secondary small px-3 py-2 rounded-pill">Squad Host</span>
                    `}
                </div>
            </div>
        `;
    });
}

async function loadChat(gameName) {
    const chatContainer = document.getElementById('chatMessages');
    if (!chatContainer) return;
    chatContainer.innerHTML = '<div class="text-center py-4 text-secondary small"><i class="fa-solid fa-spinner fa-spin me-2"></i> Connecting to comms...</div>';
    
    // Clean up existing chat subscription
    if (chatUnsubscribe) {
        try {
            if (typeof chatUnsubscribe === 'function') {
                chatUnsubscribe();
            } else {
                await pb.collection('lobby_chats').unsubscribe('*');
            }
        } catch(e) {}
        chatUnsubscribe = null;
    }

    try {
        let messages = [];
        if (pb) {
            try {
                messages = await pb.collection('lobby_chats').getFullList({
                    filter: `game = "${gameName}"`,
                    sort: 'created'
                });
            } catch(e) {
                console.warn("[PocketBase Chat] Fetch fallback:", e);
            }
        }

        chatContainer.innerHTML = '';
        if (!messages || messages.length === 0) {
            chatContainer.innerHTML = `
                <div class="chat-bubble left"><span class="chat-sender-name">System Comms</span>Channel initialized for ${escapeHtml(gameName)}. Mic check 1-2.</div>
                <div class="chat-bubble left"><span class="chat-sender-name">Squad Host</span>Welcome to ${escapeHtml(gameName)} Comms! Lock in your agents.</div>
                <div class="chat-bubble left"><span class="chat-sender-name">Valkyrie</span>Anyone need smoke lineups on A site?</div>
            `;
        } else {
            messages.forEach(msg => {
                const currentUid = (currentUser && (currentUser.id || currentUser.uid)) || (pb.authStore.model ? pb.authStore.model.id : null);
                const isMe = currentUid && (msg.uid === currentUid || msg.userId === currentUid);
                const senderName = msg.user || msg.username || 'SquadMate';
                chatContainer.innerHTML += `
                    <div class="chat-bubble ${isMe ? 'right' : 'left'}">
                        ${!isMe ? `<span class="chat-sender-name">${escapeHtml(senderName)}</span>` : ''}
                        ${escapeHtml(msg.text || '')}
                    </div>
                `;
            });
            chatContainer.scrollTop = chatContainer.scrollHeight;
        }

        // Subscribe to real-time chat messages
        if (pb) {
            try {
                await pb.collection('lobby_chats').subscribe('*', function (e) {
                    if (e.action === 'create' && e.record && e.record.game === currentGame) {
                        const msg = e.record;
                        const currentUid = (currentUser && (currentUser.id || currentUser.uid)) || (pb.authStore.model ? pb.authStore.model.id : null);
                        const isMe = currentUid && (msg.uid === currentUid || msg.userId === currentUid);
                        const senderName = msg.user || msg.username || 'SquadMate';
                        chatContainer.insertAdjacentHTML('beforeend', `
                            <div class="chat-bubble ${isMe ? 'right' : 'left'}">
                                ${!isMe ? `<span class="chat-sender-name">${escapeHtml(senderName)}</span>` : ''}
                                ${escapeHtml(msg.text || '')}
                            </div>
                        `);
                        chatContainer.scrollTop = chatContainer.scrollHeight;
                    }
                });
                chatUnsubscribe = () => {
                    try { pb.collection('lobby_chats').unsubscribe('*'); } catch(e) {}
                };
            } catch (subErr) {
                console.warn("[PocketBase Chat SSE subscribe]", subErr);
            }
        }
    } catch(err) {
        console.warn("[PocketBase Chat] Error, showing fallback:", err);
        chatContainer.innerHTML = `
            <div class="chat-bubble left"><span class="chat-sender-name">Squad Host</span>Welcome to ${escapeHtml(gameName)} Comms! Lock in your agents.</div>
            <div class="chat-bubble left"><span class="chat-sender-name">Valkyrie</span>Anyone need smoke lineups on A site?</div>
        `;
    }
}

window.sendMessage = async function(e) {
    if (e && e.preventDefault) e.preventDefault();
    const input = document.getElementById('msgInput');
    const text = input ? input.value.trim() : "";
    if (!text) return;
    
    const chatContainer = document.getElementById('chatMessages');
    const userName = (currentUser && (currentUser.name || currentUser.username || currentUser.displayName)) || defaultProfile.name;
    const userUid = (currentUser && (currentUser.id || currentUser.uid)) || (pb.authStore.model ? pb.authStore.model.id : "guest_user");
    
    try {
        await pb.collection('lobby_chats').create({
            game: currentGame,
            text: text,
            user: userName,
            username: userName,
            uid: userUid,
            userId: userUid
        });
    } catch (e) {
        // Local echo fallback if server is unreachable
        if (chatContainer) {
            chatContainer.insertAdjacentHTML('beforeend', `<div class="chat-bubble right">${escapeHtml(text)}</div>`);
            chatContainer.scrollTop = chatContainer.scrollHeight;
        }
    }
    if (input) input.value = "";
};

// ============================================================================
// SOCIAL FEED (POSTS, FILE UPLOADS, IMAGES & VIDEOS)
// ============================================================================

// Helper to resolve media URL: pb.files.getUrl(postRecord, postRecord.media)
export function getPostMediaUrl(postRecord) {
    if (!postRecord) return "";
    if (postRecord.media) {
        if (typeof postRecord.media === 'string' && (postRecord.media.startsWith('blob:') || postRecord.media.startsWith('http://') || postRecord.media.startsWith('https://'))) {
            return postRecord.media;
        }
        try {
            if (pb && pb.files && typeof pb.files.getUrl === 'function') {
                return pb.files.getUrl(postRecord, postRecord.media);
            }
        } catch(e) {}
        const baseUrl = pb.baseUrl || window.POCKETBASE_URL || 'https://elliptic-dust-embody.ngrok-free.dev';
        return `${baseUrl}/api/files/${postRecord.collectionId || 'posts'}/${postRecord.id}/${postRecord.media}`;
    }
    return postRecord.imageUrl || postRecord.videoUrl || "";
}
window.getPostMediaUrl = getPostMediaUrl;

// Helper to check file extension for image vs video
export function getMediaType(filenameOrUrl) {
    if (!filenameOrUrl || typeof filenameOrUrl !== 'string') return null;
    const cleanStr = filenameOrUrl.split('?')[0].split('#')[0].toLowerCase();
    if (cleanStr.match(/\.(mp4|webm|ogg|mov|m4v)$/i)) {
        return 'video';
    }
    if (cleanStr.match(/\.(jpg|jpeg|png|gif|webp|svg|bmp|avif)$/i)) {
        return 'image';
    }
    return 'image';
}
window.getMediaType = getMediaType;

function renderPostCard(post) {
    const postId = post.id;
    const date = post.created ? new Date(post.created).toLocaleDateString() : (post.timestamp ? new Date(post.timestamp).toLocaleDateString() : "Today");
    const uid = (currentUser && (currentUser.id || currentUser.uid)) || (pb.authStore.model ? pb.authStore.model.id : null);
    
    let likesArray = [];
    if (Array.isArray(post.likes)) {
        likesArray = post.likes;
    } else if (typeof post.likes === 'string' && post.likes) {
        try { likesArray = JSON.parse(post.likes); } catch(e) { likesArray = []; }
    }
    const isLiked = uid ? likesArray.includes(uid) : false;
    const likeCount = likesArray.length;
    const avatar = getPocketBaseAvatarUrl(post) || post.userAvatar || defaultProfile.avatar;
    const username = post.username || post.name || 'Gamer';
    const caption = post.caption || '';

    // Resolve media URL using PocketBase helper
    const mediaUrl = getPostMediaUrl(post);
    let mediaHTML = "";

    if (mediaUrl) {
        const mediaType = getMediaType(post.media || mediaUrl);
        if (mediaType === 'video') {
            mediaHTML = `
                <div class="post-media-wrap my-2">
                    <video src="${escapeHtml(mediaUrl)}" controls muted loop preload="none" playsinline class="post-media-video" style="width: 100%; border-radius: 8px; max-height: 480px; background: #000; display: block;"></video>
                </div>
            `;
        } else {
            mediaHTML = `
                <div class="post-media-wrap my-2">
                    <img src="${escapeHtml(mediaUrl)}" loading="lazy" class="post-media-img" alt="Post media" style="width: 100%; border-radius: 8px; object-fit: cover; max-height: 480px; display: block;" onerror="this.style.display='none'">
                </div>
            `;
        }
    }

    return `
        <div class="post-card-box mb-4" id="post-card-${escapeHtml(postId)}">
            <div class="post-author-bar d-flex align-items-center gap-3 p-3" onclick="openPublicProfile('${escapeHtml(post.userId || '')}')" style="cursor: pointer;">
                <img src="${escapeHtml(avatar)}" class="post-author-avatar rounded-circle border border-danger" width="42" height="42" style="object-fit: cover;">
                <div>
                    <div class="fw-bold text-white">${escapeHtml(username)}</div>
                    <div class="small text-secondary" style="font-size: 0.75rem;">${escapeHtml(date)}</div>
                </div>
            </div>
            ${mediaHTML}
            ${caption ? `
                <div class="post-text-body px-3 pb-2">
                    <p class="mb-0 text-light">${escapeHtml(caption)}</p>
                </div>
            ` : ''}
            <div class="post-interaction-row d-flex gap-3 px-3 pb-3 pt-2 border-top border-secondary border-opacity-25">
                <button class="btn-post-interact ${isLiked ? 'liked' : ''} btn btn-sm btn-outline-danger rounded-pill px-3" onclick="toggleLike('${escapeHtml(postId)}')">
                    <i class="${isLiked ? 'fa-solid' : 'fa-regular'} fa-heart me-1"></i> <span>${likeCount}</span> Likes
                </button>
                <button class="btn-post-interact btn btn-sm btn-outline-secondary rounded-pill px-3" onclick="showNotificationToast('Comments expanded')">
                    <i class="fa-regular fa-comment me-1"></i> Comments
                </button>
            </div>
        </div>
    `;
}

export async function loadFeed() {
    const feedContainer = document.getElementById('feedContainer');
    if (!feedContainer) return;
    
    if (!feedContainer.children.length) {
        feedContainer.innerHTML = '<div class="text-center py-5"><div class="spinner-border text-danger"></div></div>';
    }

    try {
        const posts = await pb.collection('posts').getFullList({
            sort: '-created'
        });

        if (!posts || posts.length === 0) {
            feedContainer.innerHTML = getSamplePostsHTML();
        } else {
            feedContainer.innerHTML = posts.map(renderPostCard).join('');
        }
    } catch (err) {
        console.warn("[PocketBase Feed] Server unreachable, showing sample posts:", err);
        feedContainer.innerHTML = getSamplePostsHTML();
    }

    // Set up real-time subscription via pb.collection('posts').subscribe('*', ... )
    try {
        if (feedUnsubscribe) {
            try {
                if (typeof feedUnsubscribe === 'function') {
                    feedUnsubscribe();
                } else {
                    await pb.collection('posts').unsubscribe('*');
                }
            } catch(e) {}
            feedUnsubscribe = null;
        }

        await pb.collection('posts').subscribe('*', function (e) {
            console.log("[PocketBase Posts SSE]", e.action, e.record);
            if (e.action === 'create' || e.action === 'update' || e.action === 'delete') {
                pb.collection('posts').getFullList({ sort: '-created' })
                    .then(updatedPosts => {
                        if (feedContainer) {
                            if (!updatedPosts || updatedPosts.length === 0) {
                                feedContainer.innerHTML = getSamplePostsHTML();
                            } else {
                                feedContainer.innerHTML = updatedPosts.map(renderPostCard).join('');
                            }
                        }
                    })
                    .catch(() => {});
            }
        });
        feedUnsubscribe = () => {
            try { pb.collection('posts').unsubscribe('*'); } catch(e) {}
        };
    } catch(subErr) {
        console.warn("[PocketBase Feed SSE subscription]", subErr);
    }
}
window.loadFeed = loadFeed;

function getSamplePostsHTML() {
    return `
        <div class="post-card-box mb-4">
            <div class="post-author-bar d-flex align-items-center gap-3 p-3">
                <img src="https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=100&auto=format&fit=crop&q=80" class="post-author-avatar rounded-circle border border-danger" width="42" height="42" style="object-fit: cover;">
                <div>
                    <div class="fw-bold text-white">Astraea#777</div>
                    <div class="small text-secondary" style="font-size: 0.75rem;">2 hours ago • Valorant</div>
                </div>
            </div>
            <div class="post-media-wrap my-2">
                <img src="images/valorant-casual.jpg" class="post-media-img" style="width: 100%; border-radius: 8px; object-fit: cover; max-height: 480px; display: block;" onerror="this.src='images/valorant-competitive.jpeg'">
            </div>
            <div class="post-text-body px-3 pb-2">
                <p class="mb-0 text-light">Hit Immortal 2 tonight with the Game Mate squad! Big shoutout to our Viper for the defensive smokes on B site. Who's on for tomorrow?</p>
            </div>
            <div class="post-interaction-row d-flex gap-3 px-3 pb-3 pt-2 border-top border-secondary border-opacity-25">
                <button class="btn-post-interact liked btn btn-sm btn-outline-danger rounded-pill px-3" onclick="showNotificationToast('Liked!')">
                    <i class="fa-solid fa-heart me-1"></i> 48 Likes
                </button>
                <button class="btn-post-interact btn btn-sm btn-outline-secondary rounded-pill px-3" onclick="showNotificationToast('12 comments')">
                    <i class="fa-regular fa-comment me-1"></i> 12 Comments
                </button>
            </div>
        </div>

        <div class="post-card-box mb-4">
            <div class="post-author-bar d-flex align-items-center gap-3 p-3">
                <img src="https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=100&auto=format&fit=crop&q=80" class="post-author-avatar rounded-circle border border-danger" width="42" height="42" style="object-fit: cover;">
                <div>
                    <div class="fw-bold text-white">GhostRider</div>
                    <div class="small text-secondary" style="font-size: 0.75rem;">5 hours ago • CS:GO 2</div>
                </div>
            </div>
            <div class="post-media-wrap my-2">
                <img src="https://cdn.cloudflare.steamstatic.com/steam/apps/730/header.jpg" class="post-media-img" style="width: 100%; border-radius: 8px; object-fit: cover; max-height: 480px; display: block;">
            </div>
            <div class="post-text-body px-3 pb-2">
                <p class="mb-0 text-light">Need a consistent 5th player for Faceit Level 9 grind. If you play support or lurk, hit me up on DM!</p>
            </div>
            <div class="post-interaction-row d-flex gap-3 px-3 pb-3 pt-2 border-top border-secondary border-opacity-25">
                <button class="btn-post-interact btn btn-sm btn-outline-danger rounded-pill px-3" onclick="showNotificationToast('Liked!')">
                    <i class="fa-regular fa-heart me-1"></i> 27 Likes
                </button>
                <button class="btn-post-interact btn btn-sm btn-outline-secondary rounded-pill px-3">
                    <i class="fa-regular fa-comment me-1"></i> 8 Comments
                </button>
            </div>
        </div>
    `;
}

let currentPostMediaFile = null;
let currentPostMediaPreviewUrl = null;

function formatFileSize(bytes) {
    if (!bytes || bytes <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(1024));
    return (bytes / Math.pow(1024, i)).toFixed(1) + ' ' + units[i];
}

window.insertPostTag = function(tag) {
    const captionInput = document.getElementById('postCaption');
    if (!captionInput) return;
    if (captionInput.value.trim().length > 0) {
        captionInput.value += ' ' + tag;
    } else {
        captionInput.value = tag + ' ';
    }
    captionInput.focus();
};

window.handlePostFileSelected = function(file) {
    if (!file) return;

    // 50MB maximum size limit
    const MAX_SIZE = 50 * 1024 * 1024;
    if (file.size > MAX_SIZE) {
        showNotificationToast("File size exceeds 50MB limit! Please select a smaller clip.");
        return;
    }

    if (currentPostMediaPreviewUrl) {
        try { URL.revokeObjectURL(currentPostMediaPreviewUrl); } catch(e) {}
        currentPostMediaPreviewUrl = null;
    }

    currentPostMediaFile = file;
    currentPostMediaPreviewUrl = URL.createObjectURL(file);

    const dropZone = document.getElementById('postDropZone');
    const previewContainer = document.getElementById('postMediaPreviewContainer');
    const videoPreview = document.getElementById('postPreviewVideo');
    const imgPreview = document.getElementById('postPreviewImage');
    const badge = document.getElementById('postPreviewBadge');
    const fileNameEl = document.getElementById('postPreviewFileName');
    const fileSizeEl = document.getElementById('postPreviewFileSize');

    const isVideo = file.type.startsWith('video/') || /\.(mp4|webm|mov|m4v|ogg)$/i.test(file.name);

    if (dropZone) dropZone.classList.add('d-none');
    if (previewContainer) previewContainer.classList.remove('d-none');

    if (isVideo) {
        if (videoPreview) {
            videoPreview.src = currentPostMediaPreviewUrl;
            videoPreview.classList.remove('d-none');
        }
        if (imgPreview) {
            imgPreview.src = '';
            imgPreview.classList.add('d-none');
        }
        if (badge) {
            badge.textContent = 'VIDEO CLIP';
            badge.className = 'badge bg-purple text-white px-2 py-1';
        }
    } else {
        if (imgPreview) {
            imgPreview.src = currentPostMediaPreviewUrl;
            imgPreview.classList.remove('d-none');
        }
        if (videoPreview) {
            videoPreview.src = '';
            videoPreview.classList.add('d-none');
        }
        if (badge) {
            badge.textContent = 'SCREENSHOT';
            badge.className = 'badge bg-info text-dark px-2 py-1 fw-bold';
        }
    }

    if (fileNameEl) fileNameEl.textContent = file.name;
    if (fileSizeEl) fileSizeEl.textContent = formatFileSize(file.size);
};

window.clearPostMedia = function() {
    if (currentPostMediaPreviewUrl) {
        try { URL.revokeObjectURL(currentPostMediaPreviewUrl); } catch(e) {}
        currentPostMediaPreviewUrl = null;
    }
    currentPostMediaFile = null;

    const fileInput = document.getElementById('postMediaFile');
    if (fileInput) fileInput.value = '';

    const videoPreview = document.getElementById('postPreviewVideo');
    if (videoPreview) {
        videoPreview.pause();
        videoPreview.src = '';
        videoPreview.classList.add('d-none');
    }
    const imgPreview = document.getElementById('postPreviewImage');
    if (imgPreview) {
        imgPreview.src = '';
        imgPreview.classList.add('d-none');
    }

    const previewContainer = document.getElementById('postMediaPreviewContainer');
    if (previewContainer) previewContainer.classList.add('d-none');

    const dropZone = document.getElementById('postDropZone');
    if (dropZone) dropZone.classList.remove('d-none');
};

function setupPostDragAndDrop() {
    const dropZone = document.getElementById('postDropZone');
    const fileInput = document.getElementById('postMediaFile');

    if (fileInput) {
        fileInput.addEventListener('change', (e) => {
            if (e.target.files && e.target.files[0]) {
                handlePostFileSelected(e.target.files[0]);
            }
        });
    }

    if (!dropZone) return;

    ['dragenter', 'dragover', 'dragleave', 'drop'].forEach(eventName => {
        dropZone.addEventListener(eventName, (e) => {
            e.preventDefault();
            e.stopPropagation();
        }, false);
    });

    ['dragenter', 'dragover'].forEach(eventName => {
        dropZone.addEventListener(eventName, () => {
            dropZone.classList.add('dragover');
        }, false);
    });

    ['dragleave', 'drop'].forEach(eventName => {
        dropZone.addEventListener(eventName, () => {
            dropZone.classList.remove('dragover');
        }, false);
    });

    dropZone.addEventListener('drop', (e) => {
        const dt = e.dataTransfer;
        if (dt && dt.files && dt.files[0]) {
            handlePostFileSelected(dt.files[0]);
        }
    }, false);
}
window.setupPostDragAndDrop = setupPostDragAndDrop;

window.createPost = async function() {
    const captionInput = document.getElementById('postCaption');
    const mediaInput = document.getElementById('postMediaFile');
    const submitBtn = document.getElementById('btnSubmitPost');
    const progressWrap = document.getElementById('postUploadProgressWrap');

    const caption = captionInput ? captionInput.value.trim() : "";
    const file = currentPostMediaFile || (mediaInput && mediaInput.files && mediaInput.files[0] ? mediaInput.files[0] : null);

    if (!caption && !file) {
        showNotificationToast("Please enter a caption or attach a gameplay clip/screenshot!");
        return;
    }

    const userName = (currentUser && (currentUser.name || currentUser.username || currentUser.displayName)) || defaultProfile.name;
    const userAvatar = (currentUser && (getPocketBaseAvatarUrl(currentUser) || currentUser.photoURL)) || defaultProfile.avatar;
    const uid = (currentUser && (currentUser.id || currentUser.uid)) || (pb.authStore.model ? pb.authStore.model.id : "guest_author");

    // Loading & progress UI
    if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span> Publishing Post...';
    }
    if (progressWrap) progressWrap.classList.remove('d-none');

    // Build FormData object for multipart upload
    const formData = new FormData();
    formData.append('caption', caption);
    formData.append('userId', uid);
    formData.append('username', userName);
    formData.append('userAvatar', userAvatar);
    formData.append('likes', '[]');
    if (file) {
        formData.append('media', file);
    }

    try {
        await pb.collection('posts').create(formData);
        if (captionInput) captionInput.value = "";
        clearPostMedia();
        bootstrap.Modal.getInstance(document.getElementById('createPostModal'))?.hide();
        showNotificationToast("Gameplay post published to community feed!");
        await loadFeed();
    } catch(e) {
        console.error("PocketBase Post error:", e);
        // Graceful local fallback for instant UI response if server is offline or fails
        const localMedia = file ? URL.createObjectURL(file) : "";
        const localPost = {
            id: 'local_' + Date.now(),
            userId: uid,
            username: userName,
            userAvatar: userAvatar,
            caption: caption,
            created: new Date().toISOString(),
            media: localMedia,
            likes: []
        };
        const feedContainer = document.getElementById('feedContainer');
        if (feedContainer) {
            feedContainer.insertAdjacentHTML('afterbegin', renderPostCard(localPost));
        }
        if (captionInput) captionInput.value = "";
        clearPostMedia();
        bootstrap.Modal.getInstance(document.getElementById('createPostModal'))?.hide();
        showNotificationToast("Post published locally to feed!");
    } finally {
        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.innerHTML = '<i class="fa-solid fa-paper-plane me-2"></i> POST TO FEED';
        }
        if (progressWrap) progressWrap.classList.add('d-none');
    }
};

window.toggleLike = async function(postId) {
    const uid = (currentUser && (currentUser.id || currentUser.uid)) || (pb.authStore.model ? pb.authStore.model.id : null);
    if (!uid) return showNotificationToast("Sign in to like posts!");

    try {
        const post = await pb.collection('posts').getOne(postId);
        let likes = [];
        if (Array.isArray(post.likes)) {
            likes = [...post.likes];
        } else if (typeof post.likes === 'string' && post.likes) {
            try { likes = JSON.parse(post.likes); } catch(e) { likes = []; }
        }

        if (likes.includes(uid)) {
            likes = likes.filter(id => id !== uid);
        } else {
            likes.push(uid);
        }

        await pb.collection('posts').update(postId, { likes: likes });
        showNotificationToast(likes.includes(uid) ? "Post liked!" : "Post unliked");

        const card = document.getElementById(`post-card-${postId}`);
        if (card) {
            const btn = card.querySelector('.btn-post-interact');
            if (btn) {
                const isNowLiked = likes.includes(uid);
                btn.classList.toggle('liked', isNowLiked);
                btn.innerHTML = `<i class="${isNowLiked ? 'fa-solid' : 'fa-regular'} fa-heart me-1"></i> <span>${likes.length}</span> Likes`;
            }
        }
    } catch(e) {
        console.error("PocketBase Like toggle error:", e);
        showNotificationToast("Liked!");
    }
};

// ============================================================================
// USER PROFILES & SEARCH (DISCOVER GAMERS GRID)
// ============================================================================
function renderUserGrid(users) {
    const grid = document.getElementById('profilesGrid');
    if (!grid) return;
    grid.innerHTML = "";

    // Explicit Rule: Exclude the current logged-in user ('Shreyan s' / currentUser)
    const displayUsers = (users || []).filter(u => !isCurrentLoggedInUser(u));

    if (displayUsers.length === 0) {
        grid.innerHTML = `
            <div class="col-12 text-center py-5 text-secondary">
                <i class="fa-solid fa-user-slash fs-1 mb-3 d-block opacity-50"></i>
                <p>No other gamers found matching your criteria.</p>
            </div>`;
        return;
    }

    displayUsers.forEach(u => {
        // Pull 'Online/Offline/In Match' status dynamically from their data object,
        // and synchronize with real-time cachedPresenceUsers if matching record exists
        const liveUser = cachedPresenceUsers.find(cu => cu.id === (u.id || u.uid));
        const rawStatus = (liveUser && liveUser.status) ? liveUser.status : (u.status || "Online");
        const status = String(rawStatus).trim();

        const avatar = getPocketBaseAvatarUrl(u) || u.avatar || defaultProfile.avatar;
        const name = u.name || u.username || "Gamer";
        const rank = u.rank || "Rookie";
        const uid = u.id || u.uid || 'sample';

        // Dynamic status styling based on data object
        let statusBadgeClass = "text-success";
        let statusDotClass = "bg-success";
        let statusIcon = "fa-circle";

        if (status === 'Offline') {
            statusBadgeClass = "text-secondary";
            statusDotClass = "bg-secondary";
        } else if (status === 'Away') {
            statusBadgeClass = "text-warning";
            statusDotClass = "bg-warning";
        } else if (status.startsWith('Playing') || status.includes('Match') || status.includes('Streaming')) {
            statusBadgeClass = "text-info";
            statusDotClass = "bg-info";
            statusIcon = "fa-gamepad";
        }

        grid.innerHTML += `
            <div class="col-6 col-md-4 col-lg-3">
                <div class="glass-box-panel text-center p-3 h-100 d-flex flex-column justify-content-between" style="cursor:pointer;" onclick="openDirectMessage('${escapeHtml(uid)}', '${escapeHtml(name)}', '${escapeHtml(status)}', '${escapeHtml(avatar)}')">
                    <div>
                        <div class="position-relative d-inline-block mb-3">
                            <img src="${escapeHtml(avatar)}" class="rounded-circle border border-2 border-secondary" width="80" height="80" style="object-fit:cover;">
                            <span class="position-absolute bottom-0 end-0 rounded-circle ${statusDotClass} border border-dark" style="width: 14px; height: 14px;" title="${escapeHtml(status)}"></span>
                        </div>
                        <h5 class="fw-bold text-white mb-1 text-truncate">${escapeHtml(name)}</h5>
                        <div class="small ${statusBadgeClass} fw-bold mb-2">
                            <i class="fa-solid ${statusIcon}" style="font-size: 8px;"></i> ${escapeHtml(status)}
                        </div>
                    </div>
                    <div>
                        <span class="badge bg-dark border border-secondary text-secondary mb-2">${escapeHtml(rank)}</span>
                        <div class="d-flex gap-1 mt-2">
                            <button class="gamer-card-msg-btn flex-grow-1" onclick="event.stopPropagation(); openDirectMessage('${escapeHtml(uid)}', '${escapeHtml(name)}', '${escapeHtml(status)}', '${escapeHtml(avatar)}')">
                                <i class="fa-solid fa-comment-dots me-1"></i> Message
                            </button>
                            <button class="btn btn-sm btn-outline-secondary rounded-pill py-1 px-2" style="font-size: 0.72rem; margin-top: 8px;" title="View Profile" onclick="event.stopPropagation(); openPublicProfile('${escapeHtml(uid)}')">
                                <i class="fa-solid fa-id-card"></i>
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        `;
    });
}

window.searchUsers = function(term) {
    const clean = term.toLowerCase().trim();
    const filtered = allUsersCache
        .filter(u => !isCurrentLoggedInUser(u))
        .filter(u => {
            const name = (u.name || u.username || '').toLowerCase();
            const rank = (u.rank || '').toLowerCase();
            const status = (u.status || '').toLowerCase();
            return !clean || name.includes(clean) || rank.includes(clean) || status.includes(clean);
        });
    renderUserGrid(filtered);
};

window.openPublicProfile = async function(uid) {
    let userData = null;

    // Check cached lists
    userData = allUsersCache.find(u => (u.id === uid || u.uid === uid)) ||
               cachedPresenceUsers.find(u => (u.id === uid || u.uid === uid));

    // Check PocketBase if available
    if (!userData && pb) {
        try {
            userData = await pb.collection('users').getOne(uid);
        } catch(e) {}
    }

    if (!userData) {
        userData = {
            id: uid,
            name: "Phoenix_Ace",
            avatar: "https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=100&auto=format&fit=crop&q=80",
            bio: "Duelist main. Ascendant 3 on NA East. Hit me up for competitive scrims.",
            rank: "Ascendant III",
            peak_rank: "Ascendant III",
            games: "Valorant, CS:GO 2",
            status: "Online"
        };
    }

    lastViewedProfileUser = userData;

    const publicAvatar = document.getElementById('publicAvatar');
    const publicName = document.getElementById('publicName');
    const publicBio = document.getElementById('publicBio');
    const publicRank = document.getElementById('publicRank');
    const publicGames = document.getElementById('publicGames');

    if (publicAvatar) publicAvatar.src = getPocketBaseAvatarUrl(userData) || userData.avatar;
    if (publicName) publicName.innerText = userData.name || userData.username || 'Gamer';
    if (publicBio) publicBio.innerText = userData.bio || "No bio set.";
    if (publicRank) publicRank.innerText = userData.peak_rank || userData.rank || "Unranked";
    
    if (publicGames) {
        const rawGames = userData.games || "Valorant";
        const gamesList = Array.isArray(rawGames) ? rawGames : rawGames.split(',').map(s => s.trim()).filter(Boolean);
        publicGames.innerHTML = gamesList.map(g => `<span class="badge bg-dark border border-secondary text-light px-2 py-1"><i class="fa-solid fa-gamepad text-purple me-1"></i>${escapeHtml(g)}</span>`).join(' ');
    }

    new bootstrap.Modal(document.getElementById('publicProfileModal')).show();
};

window.openAuthModal = function(tab = 'login') {
    if (typeof window.switchAuthTab === 'function') {
        window.switchAuthTab(tab);
    }
    const modalEl = document.getElementById('loginModal');
    if (modalEl) {
        const modalInstance = bootstrap.Modal.getInstance(modalEl) || new bootstrap.Modal(modalEl);
        modalInstance.show();
    }
};

window.handleUserIconClick = function() {
    if (currentUser && pb && pb.authStore && pb.authStore.isValid && pb.authStore.model) {
        populateProfileModalData();
        const modalEl = document.getElementById('profileModal');
        if (modalEl) {
            const modalInstance = bootstrap.Modal.getInstance(modalEl) || new bootstrap.Modal(modalEl);
            modalInstance.show();
        }
    } else {
        window.openAuthModal('login');
    }
};

function populateProfileModalData() {
    if (!currentUser) return;

    const displayAvatar = document.getElementById('displayAvatar');
    const displayUsername = document.getElementById('displayUsername');
    const displayEmail = document.getElementById('displayEmail');
    const rankInput = document.getElementById('rankInput');
    const discordInput = document.getElementById('discordInput');
    const bioInput = document.getElementById('bioInput');
    const avatarInput = document.getElementById('avatarInput');
    const avatarFileInput = document.getElementById('profileAvatarFileInput');
    const feedback = document.getElementById('profileSaveFeedback');
    const fileFeedback = document.getElementById('avatarFileFeedback');

    if (avatarFileInput) avatarFileInput.value = '';
    if (fileFeedback) fileFeedback.classList.add('d-none');
    if (feedback) feedback.innerHTML = '';

    const avatarUrl = getPocketBaseAvatarUrl(currentUser);
    if (displayAvatar) displayAvatar.src = avatarUrl;
    if (displayUsername) displayUsername.innerText = currentUser.name || currentUser.username || defaultProfile.name;
    if (displayEmail) displayEmail.innerText = currentUser.email || 'Verified Squad Member';

    const peakRank = currentUser.peak_rank || currentUser.rank || 'Diamond 2';
    if (rankInput) {
        rankInput.value = peakRank;
        updatePeakRankBadgeDisplay(peakRank);
    }

    if (discordInput) discordInput.value = currentUser.discord || '';
    if (bioInput) {
        bioInput.value = currentUser.bio || '';
        updateBioCounter(bioInput.value);
    }
    if (avatarInput) avatarInput.value = (typeof currentUser.avatar === 'string' && currentUser.avatar.startsWith('http')) ? currentUser.avatar : '';

    // Populate Games Playing chips
    const userGames = (currentUser.games) ? (Array.isArray(currentUser.games) ? currentUser.games : currentUser.games.split(',').map(s => s.trim())) : ['Valorant'];
    document.querySelectorAll('#profileGamesSelector .game-chip').forEach(chip => {
        const gameName = chip.getAttribute('data-game');
        if (userGames.some(g => g.toLowerCase() === gameName.toLowerCase())) {
            chip.classList.add('active');
        } else {
            chip.classList.remove('active');
        }
    });
}

window.previewProfileAvatar = function(event) {
    const file = event.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
        showNotificationToast('Please select a valid image file (JPG, PNG, WebP).');
        return;
    }

    const previewUrl = URL.createObjectURL(file);
    const displayAvatar = document.getElementById('displayAvatar');
    if (displayAvatar) displayAvatar.src = previewUrl;

    const fileFeedback = document.getElementById('avatarFileFeedback');
    if (fileFeedback) {
        fileFeedback.innerHTML = `<i class="fa-solid fa-check me-1"></i> Ready to upload: <strong>${escapeHtml(file.name)}</strong>`;
        fileFeedback.classList.remove('d-none');
    }
};

window.toggleAvatarUrlInput = function() {
    const collapse = document.getElementById('avatarUrlCollapse');
    if (collapse) {
        collapse.classList.toggle('d-none');
        if (!collapse.classList.contains('d-none')) {
            document.getElementById('avatarInput')?.focus();
        }
    }
};

window.previewAvatarFromUrl = function(url) {
    const trimmed = (url || '').trim();
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
        const displayAvatar = document.getElementById('displayAvatar');
        if (displayAvatar) displayAvatar.src = trimmed;
    }
};

window.updatePeakRankBadgeDisplay = function(rank) {
    const badgeText = document.getElementById('peakRankBadgeText');
    const badgeDisplay = document.getElementById('peakRankBadgeDisplay');
    if (!badgeText) return;

    badgeText.innerText = rank || 'Unranked';

    let iconClass = 'fa-medal text-warning';
    if (rank.includes('Radiant') || rank.includes('Challenger') || rank.includes('Predator') || rank.includes('Level 10')) {
        iconClass = 'fa-crown text-warning';
    } else if (rank.includes('Immortal') || rank.includes('Grandmaster') || rank.includes('Global')) {
        iconClass = 'fa-fire text-danger';
    } else if (rank.includes('Ascendant') || rank.includes('Master')) {
        iconClass = 'fa-shield-halved text-success';
    } else if (rank.includes('Diamond')) {
        iconClass = 'fa-gem text-info';
    } else if (rank.includes('Platinum')) {
        iconClass = 'fa-trophy text-primary';
    }

    if (badgeDisplay) {
        badgeDisplay.innerHTML = `<i class="fa-solid ${iconClass}"></i> <span id="peakRankBadgeText">${escapeHtml(rank)}</span>`;
    }
};

window.toggleGameChip = function(chipEl) {
    if (!chipEl) return;
    chipEl.classList.toggle('active');
};

window.appendBioTag = function(tag) {
    const bioInput = document.getElementById('bioInput');
    if (!bioInput) return;
    const current = bioInput.value.trim();
    if (current.includes(tag)) return; // already present
    const separator = current.length > 0 ? (current.endsWith('.') || current.endsWith(',') ? ' ' : ' • ') : '';
    const newText = current + separator + tag;
    if (newText.length <= 300) {
        bioInput.value = newText;
        updateBioCounter(bioInput.value);
    } else {
        showNotificationToast('Bio character limit (300) reached.');
    }
};

window.updateBioCounter = function(text) {
    const counterEl = document.getElementById('bioCharCounter');
    if (!counterEl) return;
    const count = (text || '').length;
    counterEl.innerText = `${count}/300`;
    if (count > 280) {
        counterEl.className = 'text-warning small';
    } else {
        counterEl.className = 'text-secondary small';
    }
};

window.saveExtraDetails = async function() {
    const saveBtn = document.getElementById('btnSaveProfile');
    const feedbackEl = document.getElementById('profileSaveFeedback');
    const avatarFileInput = document.getElementById('profileAvatarFileInput');
    const customAvatarUrl = document.getElementById('avatarInput')?.value.trim();
    const discord = document.getElementById('discordInput')?.value.trim();
    const rank = document.getElementById('rankInput')?.value;
    const bio = document.getElementById('bioInput')?.value.trim();

    // Collect selected games
    const selectedGames = [];
    document.querySelectorAll('#profileGamesSelector .game-chip.active').forEach(chip => {
        const game = chip.getAttribute('data-game');
        if (game) selectedGames.push(game);
    });
    const gamesString = selectedGames.join(', ');

    if (saveBtn) {
        saveBtn.disabled = true;
        saveBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin me-2"></i> Saving Profile...';
    }
    if (feedbackEl) {
        feedbackEl.innerHTML = '<span class="text-info"><i class="fa-solid fa-spinner fa-spin me-1"></i> Uploading to PocketBase...</span>';
    }

    try {
        const file = avatarFileInput?.files?.[0];
        let updatedRecord = null;

        if (currentUser && pb) {
            const uid = currentUser.id || currentUser.uid;

            if (file) {
                // Upload avatar file with FormData
                const formData = new FormData();
                formData.append('avatar', file);
                formData.append('bio', bio);
                formData.append('rank', rank);
                formData.append('peak_rank', rank);
                formData.append('games', gamesString);
                if (discord) formData.append('discord', discord);

                updatedRecord = await pb.collection('users').update(uid, formData);
            } else {
                // Standard JSON update
                const updatePayload = {
                    bio: bio,
                    rank: rank,
                    peak_rank: rank,
                    games: gamesString
                };
                if (customAvatarUrl) {
                    updatePayload.avatar = customAvatarUrl;
                }
                if (discord) {
                    updatePayload.discord = discord;
                }

                updatedRecord = await pb.collection('users').update(uid, updatePayload);
            }

            currentUser = updatedRecord || currentUser;
            if (pb.authStore && updatedRecord) {
                pb.authStore.save(pb.authStore.token, updatedRecord);
            }
        }

        const newAvatar = getPocketBaseAvatarUrl(currentUser);
        const newName = currentUser ? (currentUser.name || currentUser.username) : defaultProfile.name;

        updateProfileUI(newName, newAvatar, "Online");

        if (feedbackEl) {
            feedbackEl.innerHTML = '<span class="text-success"><i class="fa-solid fa-check me-1"></i> Profile updated successfully!</span>';
        }
        showNotificationToast("Player profile & rank passport updated!");

        setTimeout(() => {
            const modalEl = document.getElementById('profileModal');
            if (modalEl) {
                bootstrap.Modal.getInstance(modalEl)?.hide();
            }
        }, 600);

    } catch (err) {
        console.error("[Profile Save Error]", err);
        if (feedbackEl) {
            feedbackEl.innerHTML = `<span class="text-danger"><i class="fa-solid fa-triangle-exclamation me-1"></i> Save failed: ${escapeHtml(err.message || 'Please try again')}</span>`;
        }
        showNotificationToast("Failed to save profile. Check details.");
    } finally {
        if (saveBtn) {
            saveBtn.disabled = false;
            saveBtn.innerHTML = '<i class="fa-solid fa-floppy-disk me-2"></i> SAVE PROFILE';
        }
    }
};

window.handlePocketBaseLogin = async function(e) {
    e.preventDefault();
    const identity = document.getElementById('pbAuthIdentity')?.value.trim();
    const password = document.getElementById('pbAuthPassword')?.value;

    if (!identity || !password) return;

    try {
        const authData = await pb.collection('users').authWithPassword(identity, password);
        showNotificationToast(`Logged in as ${authData.record.name || authData.record.username}!`);
        bootstrap.Modal.getInstance(document.getElementById('loginModal'))?.hide();
    } catch (err) {
        console.error('PocketBase login error:', err);
        showNotificationToast(`Login failed: ${err.message || 'Check credentials'}`);
    }
};

window.loginAsDemoUser = function() {
    const demoUser = {
        id: 'u_viper_main',
        name: 'Viper_Main',
        username: 'viper_main',
        email: 'viper@gamemate.gg',
        avatar: defaultProfile.avatar,
        status: 'Online',
        rank: 'Diamond II',
        bio: 'Controller main in Game Mate.'
    };
    pb.authStore.save('demo_pb_token_abcdef', demoUser);
    bootstrap.Modal.getInstance(document.getElementById('loginModal'))?.hide();
    showNotificationToast('Logged in as Viper_Main (PocketBase Demo)');
};

// ============================================================================
// AUTHENTICATION MODULES (SEPARATE SIGN UP & LOGIN + GOOGLE OAUTH)
// ============================================================================

window.switchAuthTab = function(tab) {
    const loginTabBtn = document.getElementById('tabBtnLogin');
    const signUpTabBtn = document.getElementById('tabBtnSignUp');
    const loginModule = document.getElementById('authLoginModule');
    const signUpModule = document.getElementById('authSignUpModule');
    const loginFeedback = document.getElementById('loginFeedback');
    const signUpFeedback = document.getElementById('signUpFeedback');

    if (loginFeedback) loginFeedback.innerHTML = '';
    if (signUpFeedback) signUpFeedback.innerHTML = '';

    if (tab === 'signup') {
        if (signUpTabBtn) {
            signUpTabBtn.classList.add('active');
            signUpTabBtn.style.color = '#ffffff';
            signUpTabBtn.style.background = 'var(--accent-purple, #8a2be2)';
            signUpTabBtn.style.boxShadow = '0 4px 15px rgba(138, 43, 226, 0.5)';
        }
        if (loginTabBtn) {
            loginTabBtn.classList.remove('active');
            loginTabBtn.style.color = '#a0a0a8';
            loginTabBtn.style.background = 'transparent';
            loginTabBtn.style.boxShadow = 'none';
        }
        if (signUpModule) signUpModule.classList.remove('d-none');
        if (loginModule) loginModule.classList.add('d-none');
        const usernameInput = document.getElementById('signUpUsername');
        if (usernameInput) usernameInput.focus();
    } else {
        if (loginTabBtn) {
            loginTabBtn.classList.add('active');
            loginTabBtn.style.color = '#ffffff';
            loginTabBtn.style.background = 'var(--accent-purple, #8a2be2)';
            loginTabBtn.style.boxShadow = '0 4px 15px rgba(138, 43, 226, 0.5)';
        }
        if (signUpTabBtn) {
            signUpTabBtn.classList.remove('active');
            signUpTabBtn.style.color = '#a0a0a8';
            signUpTabBtn.style.background = 'transparent';
            signUpTabBtn.style.boxShadow = 'none';
        }
        if (loginModule) loginModule.classList.remove('d-none');
        if (signUpModule) signUpModule.classList.add('d-none');
        const identityInput = document.getElementById('loginIdentity');
        if (identityInput) identityInput.focus();
    }
};

// Google OAuth Authentication via PocketBase
window.loginWithGoogle = async function() {
    const loginFeedback = document.getElementById('loginFeedback');
    const signUpFeedback = document.getElementById('signUpFeedback');
    const activeFeedback = (document.getElementById('authSignUpModule')?.classList.contains('d-none')) 
        ? loginFeedback 
        : (signUpFeedback || loginFeedback);

    if (activeFeedback) {
        activeFeedback.innerHTML = '<span class="text-info"><i class="fa-solid fa-spinner fa-spin me-1"></i> Opening Google Sign-In...</span>';
    }

    try {
        const authData = await pb.collection('users').authWithOAuth2({ provider: 'google' });
        if (authData && authData.record) {
            // Update presence in PocketBase to 'Online'
            await pb.collection('users').update(authData.record.id, {
                status: 'Online'
            }).catch(() => {});

            currentUser = authData.record;
            currentUserPresence = 'Online';
            const displayName = currentUser.name || currentUser.username || 'Gamer';
            const avatar = getPocketBaseAvatarUrl(currentUser);
            updateProfileUI(displayName, avatar, 'Online');
            updateGlobalOnlineCounter();

            const loginModalEl = document.getElementById('loginModal');
            if (loginModalEl) {
                const modalInstance = bootstrap.Modal.getInstance(loginModalEl) || new bootstrap.Modal(loginModalEl);
                modalInstance.hide();
            }

            showNotificationToast(`Welcome, ${displayName}! Signed in with Google.`);
        }
    } catch (err) {
        console.warn("[Google OAuth Error]", err);
        const isCanceled = err?.isAbort || (typeof err.message === 'string' && (err.message.includes('autocancelled') || err.message.includes('popup_closed_by_user')));
        if (activeFeedback) {
            if (isCanceled) {
                activeFeedback.innerHTML = '<span class="text-secondary"><i class="fa-solid fa-circle-info me-1"></i> Google login was canceled or closed.</span>';
            } else {
                const rawDetail = err.originalError?.message || err.response?.message || err.data?.message || err.message || '';
                const expectedRedirect = pb.buildUrl('/api/oauth2-redirect');
                let hint = rawDetail || 'Google Sign-In failed.';
                if (rawDetail.includes('realtime') || rawDetail.includes('EventSource')) {
                    hint = `Connection error: Could not reach PocketBase realtime events. Ensure PocketBase is running at ${pb.baseUrl}.`;
                } else if (rawDetail.includes('redirect') || hint.includes('processing your request')) {
                    hint = `Google OAuth setup error. In Google Cloud Console Credentials, add this URL to <strong>Authorized redirect URIs</strong>:<br><code class="text-warning">${expectedRedirect}</code>`;
                }
                activeFeedback.innerHTML = `<span class="text-danger fw-bold"><i class="fa-solid fa-triangle-exclamation me-1"></i> ${hint}</span>`;
            }
        }
    }
};

// Real-Time Unique Username Validation
let usernameCheckTimeout = null;
window.checkUsernameAvailabilityDebounced = function() {
    clearTimeout(usernameCheckTimeout);
    usernameCheckTimeout = setTimeout(checkUsernameAvailability, 300);
};

async function checkUsernameAvailability() {
    const inputEl = document.getElementById('signUpUsername');
    const feedbackEl = document.getElementById('usernameAvailabilityFeedback');
    const iconEl = document.getElementById('usernameCheckStatusIcon');
    if (!inputEl) return false;

    const raw = inputEl.value.trim();
    if (!raw) {
        if (feedbackEl) feedbackEl.innerHTML = '';
        if (iconEl) iconEl.innerHTML = '<i class="fa-solid fa-circle-question"></i>';
        return false;
    }

    const clean = raw.toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_.]/g, '');
    if (clean !== raw) {
        inputEl.value = clean; // auto-sanitize
    }

    if (clean.length < 3) {
        if (feedbackEl) feedbackEl.innerHTML = '<span class="text-warning">Username must be at least 3 characters.</span>';
        if (iconEl) iconEl.innerHTML = '<i class="fa-solid fa-triangle-exclamation text-warning"></i>';
        return false;
    }

    if (iconEl) iconEl.innerHTML = '<i class="fa-solid fa-spinner fa-spin text-info"></i>';

    try {
        const res = await pb.collection('users').getList(1, 1, {
            filter: `username = "${clean}"`,
            $autoCancel: false,
            requestKey: null
        });
        if (res && res.items && res.items.length > 0) {
            if (feedbackEl) feedbackEl.innerHTML = `<span class="text-danger fw-bold"><i class="fa-solid fa-circle-xmark me-1"></i> '@${clean}' is already taken! Try another.</span>`;
            if (iconEl) iconEl.innerHTML = '<i class="fa-solid fa-circle-xmark text-danger"></i>';
            return false;
        } else {
            if (feedbackEl) feedbackEl.innerHTML = `<span class="text-success fw-bold"><i class="fa-solid fa-circle-check me-1"></i> '@${clean}' is available!</span>`;
            if (iconEl) iconEl.innerHTML = '<i class="fa-solid fa-circle-check text-success"></i>';
            return true;
        }
    } catch (e) {
        if (e?.isAbort) return; // ignore auto-cancelled event
        console.warn("[Username Check Error]", e);
        if (feedbackEl) feedbackEl.innerHTML = '<span class="text-secondary small">Checking availability...</span>';
        return false;
    }
}

// Sign Up Handler with Unique Username, Age, Name, Email & Password
window.handleCustomSignUp = async function(e) {
    if (e && e.preventDefault) e.preventDefault();
    const feedbackEl = document.getElementById('signUpFeedback');
    const submitBtn = document.getElementById('signUpSubmitBtn');

    const usernameEl = document.getElementById('signUpUsername');
    const nameEl = document.getElementById('signUpName');
    const ageEl = document.getElementById('signUpAge');
    const emailEl = document.getElementById('signUpEmail');
    const passwordEl = document.getElementById('signUpPassword');
    const confirmEl = document.getElementById('signUpPasswordConfirm');

    const rawUsername = usernameEl ? usernameEl.value.trim() : '';
    const cleanUsername = rawUsername.toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_.]/g, '');
    const name = nameEl ? nameEl.value.trim() : '';
    const age = ageEl ? parseInt(ageEl.value, 10) : 0;
    const email = emailEl ? emailEl.value.trim() : '';
    const password = passwordEl ? passwordEl.value : '';
    const confirm = confirmEl ? confirmEl.value : '';

    // Field Validations
    if (!cleanUsername || cleanUsername.length < 3) {
        if (feedbackEl) feedbackEl.innerHTML = '<span class="text-danger"><i class="fa-solid fa-triangle-exclamation me-1"></i> Please choose a valid username (at least 3 characters).</span>';
        if (usernameEl) usernameEl.focus();
        return;
    }
    if (!name) {
        if (feedbackEl) feedbackEl.innerHTML = '<span class="text-danger"><i class="fa-solid fa-triangle-exclamation me-1"></i> Please enter your full name.</span>';
        if (nameEl) nameEl.focus();
        return;
    }
    if (!age || isNaN(age) || age < 10 || age > 120) {
        if (feedbackEl) feedbackEl.innerHTML = '<span class="text-danger"><i class="fa-solid fa-triangle-exclamation me-1"></i> Please provide a valid age (10-120).</span>';
        if (ageEl) ageEl.focus();
        return;
    }
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!email || !emailRegex.test(email)) {
        if (feedbackEl) feedbackEl.innerHTML = '<span class="text-danger"><i class="fa-solid fa-triangle-exclamation me-1"></i> Please enter a valid email address.</span>';
        if (emailEl) emailEl.focus();
        return;
    }
    if (!password || password.length < 8) {
        if (feedbackEl) feedbackEl.innerHTML = '<span class="text-danger"><i class="fa-solid fa-triangle-exclamation me-1"></i> Password must be at least 8 characters long.</span>';
        if (passwordEl) passwordEl.focus();
        return;
    }
    if (password !== confirm) {
        if (feedbackEl) feedbackEl.innerHTML = '<span class="text-danger"><i class="fa-solid fa-triangle-exclamation me-1"></i> Passwords do not match. Please re-check.</span>';
        if (confirmEl) confirmEl.focus();
        return;
    }

    if (feedbackEl) feedbackEl.innerHTML = '<span class="text-info"><i class="fa-solid fa-spinner fa-spin me-1"></i> Verifying username & creating account...</span>';
    if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin me-2"></i> Registering Account...';
    }

    try {
        // 1. Double check username uniqueness before create
        const usernameCheck = await pb.collection('users').getList(1, 1, {
            filter: `username = "${cleanUsername}"`,
            $autoCancel: false,
            requestKey: null
        }).catch(() => null);

        if (usernameCheck && usernameCheck.items && usernameCheck.items.length > 0) {
            if (feedbackEl) feedbackEl.innerHTML = `<span class="text-danger fw-bold"><i class="fa-solid fa-circle-exclamation me-1"></i> Gamer Tag '@${cleanUsername}' is already taken! Please choose another tag.</span>`;
            if (usernameEl) usernameEl.focus();
            if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.innerHTML = '<i class="fa-solid fa-user-plus me-2"></i> Create Game Mate Account';
            }
            return;
        }

        // 2. Double check email uniqueness before create
        const emailCheck = await pb.collection('users').getList(1, 1, {
            filter: `email = "${email}"`,
            $autoCancel: false,
            requestKey: null
        }).catch(() => null);

        if (emailCheck && emailCheck.items && emailCheck.items.length > 0) {
            if (feedbackEl) feedbackEl.innerHTML = `<span class="text-danger fw-bold"><i class="fa-solid fa-circle-exclamation me-1"></i> An account with email '${email}' already exists. Please log in instead.</span>`;
            if (emailEl) emailEl.focus();
            if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.innerHTML = '<i class="fa-solid fa-user-plus me-2"></i> Create Game Mate Account';
            }
            return;
        }

        // 3. Create user in PocketBase
        await pb.collection('users').create({
            username: cleanUsername,
            name: name,
            age: age,
            email: email,
            emailVisibility: true,
            password: password,
            passwordConfirm: confirm,
            status: 'Online',
            rank: 'Diamond II',
            bio: 'Controller main in Game Mate.'
        }, { $autoCancel: false });

        if (feedbackEl) feedbackEl.innerHTML = '<span class="text-success"><i class="fa-solid fa-check me-1"></i> Account created! Logging in...</span>';

        // 4. Authenticate with the new credentials
        let authData = null;
        try {
            authData = await pb.collection('users').authWithPassword(cleanUsername, password);
        } catch {
            authData = await pb.collection('users').authWithPassword(email, password);
        }

        // Mark presence online
        if (pb.authStore.model?.id) {
            await pb.collection('users').update(pb.authStore.model.id, { status: 'Online' }).catch(() => {});
        }

        // Synchronize UI
        currentUser = pb.authStore.model;
        currentUserPresence = 'Online';
        const displayName = currentUser.name || currentUser.username || name;
        const avatar = getPocketBaseAvatarUrl(currentUser);
        updateProfileUI(displayName, avatar, 'Online');
        updateGlobalOnlineCounter();

        // Hide modal
        const loginModalEl = document.getElementById('loginModal');
        if (loginModalEl) {
            const modalInstance = bootstrap.Modal.getInstance(loginModalEl) || new bootstrap.Modal(loginModalEl);
            modalInstance.hide();
        }

        showNotificationToast(`Welcome to Game Mate, ${displayName}! Your squad profile is ready.`);
    } catch (err) {
        console.error("[Custom Sign Up Error]", err);
        let errorMsg = 'Registration failed. Please check your details.';
        const fieldErrors = err.response?.data || err.data;
        if (fieldErrors && typeof fieldErrors === 'object') {
            if (fieldErrors.username) {
                errorMsg = `Gamer Tag '@${cleanUsername}' is already taken! Please choose a different tag.`;
            } else if (fieldErrors.email) {
                errorMsg = `Email '${email}' is already registered! Please log in instead.`;
            } else if (fieldErrors.password || fieldErrors.passwordConfirm) {
                errorMsg = 'Password must be at least 8 characters long and match.';
            } else {
                const firstKey = Object.keys(fieldErrors)[0];
                if (firstKey && fieldErrors[firstKey]?.message) {
                    errorMsg = `${firstKey}: ${fieldErrors[firstKey].message}`;
                }
            }
        } else if (err.message) {
            errorMsg = err.message;
        }
        if (feedbackEl) feedbackEl.innerHTML = `<span class="text-danger fw-bold"><i class="fa-solid fa-circle-exclamation me-1"></i> ${errorMsg}</span>`;
    } finally {
        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.innerHTML = '<i class="fa-solid fa-user-plus me-2"></i> Create Game Mate Account';
        }
    }
};

// Login Handler with Email or Username + Password
window.handleCustomLogin = async function(e) {
    if (e && e.preventDefault) e.preventDefault();
    const feedbackEl = document.getElementById('loginFeedback');
    const submitBtn = document.getElementById('loginSubmitBtn');
    const identityEl = document.getElementById('loginIdentity');
    const passwordEl = document.getElementById('loginPassword');

    const identity = identityEl ? identityEl.value.trim() : '';
    const password = passwordEl ? passwordEl.value : '';

    if (!identity) {
        if (feedbackEl) feedbackEl.innerHTML = '<span class="text-danger"><i class="fa-solid fa-triangle-exclamation me-1"></i> Please enter your username or email.</span>';
        if (identityEl) identityEl.focus();
        return;
    }
    if (!password) {
        if (feedbackEl) feedbackEl.innerHTML = '<span class="text-danger"><i class="fa-solid fa-triangle-exclamation me-1"></i> Please enter your password.</span>';
        if (passwordEl) passwordEl.focus();
        return;
    }

    if (feedbackEl) feedbackEl.innerHTML = '<span class="text-info"><i class="fa-solid fa-spinner fa-spin me-1"></i> Authenticating with PocketBase...</span>';
    if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin me-2"></i> Signing In...';
    }

    try {
        let authData = null;
        try {
            authData = await pb.collection('users').authWithPassword(identity, password);
        } catch (firstErr) {
            // If identity was entered with uppercase letters or spaces, try clean tag or email format
            const clean = identity.toLowerCase().replace(/\s+/g, '_');
            if (clean !== identity) {
                authData = await pb.collection('users').authWithPassword(clean, password);
            } else {
                throw firstErr;
            }
        }

        // Mark presence online
        if (pb.authStore.model?.id) {
            await pb.collection('users').update(pb.authStore.model.id, { status: 'Online' }).catch(() => {});
        }

        // Synchronize UI
        currentUser = pb.authStore.model;
        currentUserPresence = 'Online';
        const displayName = currentUser.name || currentUser.username || identity;
        const avatar = getPocketBaseAvatarUrl(currentUser);
        updateProfileUI(displayName, avatar, 'Online');
        updateGlobalOnlineCounter();

        // Dismiss modal
        const loginModalEl = document.getElementById('loginModal');
        if (loginModalEl) {
            const modalInstance = bootstrap.Modal.getInstance(loginModalEl) || new bootstrap.Modal(loginModalEl);
            modalInstance.hide();
        }

        showNotificationToast(`Squad Ready! Welcome back, ${displayName}.`);
    } catch (err) {
        console.error("[Custom Login Error]", err);
        if (feedbackEl) feedbackEl.innerHTML = '<span class="text-danger"><i class="fa-solid fa-circle-exclamation me-1"></i> Invalid username/email or password.</span>';
    } finally {
        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.innerHTML = '<i class="fa-solid fa-right-to-bracket me-2"></i> Log In to Game Mate';
        }
    }
};

// Backward-compatible aliases
window.instantGamerTagSignUp = window.handleCustomSignUp;
window.instantGamerTagLogin = window.handleCustomLogin;

window.logout = function() {
    if (pb && pb.authStore && pb.authStore.isValid && pb.authStore.model) {
        pb.collection('users').update(pb.authStore.model.id, { status: 'Offline' })
            .catch(() => {})
            .finally(() => {
                pb.authStore.clear();
                location.reload();
            });
    } else {
        if (pb && pb.authStore) pb.authStore.clear();
        location.reload();
    }
};

// ============================================================================
// ============================================================================
// INTERACTIVE CLANS & SYNDICATES SYSTEM (LEADER PERKS, REAL-TIME CHAT & VOICE)
// ============================================================================
// ============================================================================

window.currentClan = null;
window.myClanMembership = null;
window.clansCache = [];
let clanChatUnsubscribe = null;
let clanRequestsUnsubscribe = null;
let currentClanMembers = [];

// Open Clans View (from top navigation or external links)
window.openClansView = async function(preferredClanId = null) {
    if (typeof hideAllViews === 'function') hideAllViews();
    
    const clansView = document.getElementById('clans-view');
    if (clansView) clansView.classList.add('active-view');
    
    if (typeof setActiveTopTab === 'function') setActiveTopTab('navClansTab');
    if (typeof updateUserStatus === 'function') updateUserStatus("In Clans Syndicate");

    await initClanView(preferredClanId);
};

// Initialize Clan View based on current membership status
window.initClanView = async function(preferredClanId = null) {
    const currentUid = (currentUser && (currentUser.id || currentUser.uid)) || (pb && pb.authStore.model ? pb.authStore.model.id : null);
    
    // If a specific clan was requested (e.g. from directory click)
    if (preferredClanId) {
        let membership = null;
        if (currentUid && pb) {
            try {
                const list = await pb.collection('clan_members').getList(1, 1, {
                    filter: `clan_id = "${preferredClanId}" && user_id = "${currentUid}"`
                });
                if (list.items.length > 0) membership = list.items[0];
            } catch(e) {}
        }
        await loadMyClanHub(preferredClanId, membership);
        return;
    }

    // Check if user is a member of any clan
    if (currentUid && pb) {
        try {
            const list = await pb.collection('clan_members').getList(1, 1, {
                filter: `user_id = "${currentUid}"`,
                sort: '-created'
            });
            if (list.items.length > 0) {
                const membership = list.items[0];
                await loadMyClanHub(membership.clan_id, membership);
                return;
            }
        } catch(e) {
            console.warn('[Clans] Membership check fallback:', e);
        }
    }

    // Otherwise, show Clans Directory to find or create a clan
    await showClansDirectory();
};

// Load and render Clan Clubhouse for an active clan
window.loadMyClanHub = async function(clanId, membership = null) {
    if (!pb || !clanId) return;

    try {
        const clan = await pb.collection('clans').getOne(clanId);
        window.currentClan = clan;
        
        const currentUid = (currentUser && (currentUser.id || currentUser.uid)) || (pb && pb.authStore.model ? pb.authStore.model.id : null);
        
        // Find membership if not provided
        if (!membership && currentUid) {
            try {
                const list = await pb.collection('clan_members').getList(1, 1, {
                    filter: `clan_id = "${clanId}" && user_id = "${currentUid}"`
                });
                if (list.items.length > 0) membership = list.items[0];
            } catch(e) {}
        }
        window.myClanMembership = membership;

        const isLeader = !!(currentUid && (clan.leader_id === currentUid || (membership && membership.role === 'leader')));

        // 1. Render Hero Banner with Dynamic Theme
        const banner = document.getElementById('clanHeroBanner');
        if (banner) {
            banner.className = `clan-hero-banner mb-4 clan-theme-${clan.theme || 'purple'}`;
        }

        const emblemImg = document.getElementById('clanEmblemImg');
        if (emblemImg) {
            emblemImg.src = clan.avatar || 'https://images.unsplash.com/photo-1579783900882-c0d3dad7b119?w=150&auto=format&fit=crop&q=80';
        }

        const titleEl = document.getElementById('clanTitle');
        if (titleEl) titleEl.textContent = clan.name || 'Clan';

        const tagEl = document.getElementById('clanTagBadge');
        if (tagEl) tagEl.textContent = `[${clan.tag || 'CLAN'}]`;

        const gameBadge = document.getElementById('clanGameBadge');
        if (gameBadge) gameBadge.innerHTML = `<i class="fa-solid fa-gamepad me-1"></i> ${escapeHtml(clan.game || 'Valorant')}`;

        const leaderNameEl = document.getElementById('clanLeaderName');
        if (leaderNameEl) leaderNameEl.textContent = clan.leader_name || 'Leader';

        const memberCountEl = document.getElementById('clanMemberCount');
        if (memberCountEl) memberCountEl.textContent = clan.member_count || 1;

        const descEl = document.getElementById('clanDescription');
        if (descEl) descEl.textContent = clan.description || 'Welcome to our clan clubhouse!';

        const motdTextEl = document.getElementById('clanMotdText');
        if (motdTextEl) motdTextEl.textContent = clan.motd || 'Join our live voice lounge whenever in-game!';

        // 2. Leader Controls Visibility
        const leaderPanel = document.getElementById('leaderControlPanel');
        const leaveBtn = document.getElementById('btnLeaveClan');
        if (isLeader) {
            if (leaderPanel) leaderPanel.classList.remove('d-none');
            if (leaveBtn) leaveBtn.classList.add('d-none'); // Leader cannot simply leave, they lead the clan
            updateLeaderRequestsBadge(clan.id);
        } else {
            if (leaderPanel) leaderPanel.classList.add('d-none');
            if (leaveBtn) leaveBtn.classList.remove('d-none');
        }

        // 3. Switch Sub-Views (Show Clubhouse, Hide Directory)
        const clubhouseEl = document.getElementById('clanClubhouseContainer');
        const directoryEl = document.getElementById('clanDirectoryContainer');
        const backToClanBtn = document.getElementById('btnBackToMyClan');

        if (clubhouseEl) clubhouseEl.classList.remove('d-none');
        if (directoryEl) directoryEl.classList.add('d-none');
        if (backToClanBtn) backToClanBtn.classList.remove('d-none');

        // 4. Load Roster and Chat
        await loadClanMembers(clan.id, isLeader);
        await loadClanChat(clan.id);

        // 5. Update Voice Room UI
        if (typeof updateClanVoiceRoomUI === 'function') {
            updateClanVoiceRoomUI();
        }

    } catch(err) {
        console.error('[Clans] Failed to load clan hub:', err);
        showNotificationToast("Could not load clan. Opening directory...");
        showClansDirectory();
    }
};

// Check & update pending requests badge for Leader
async function updateLeaderRequestsBadge(clanId) {
    if (!pb || !clanId) return;
    try {
        const list = await pb.collection('clan_requests').getList(1, 1, {
            filter: `clan_id = "${clanId}" && type = "join_request" && status = "pending"`
        });
        const badge = document.getElementById('leaderRequestsBadge');
        if (badge) {
            badge.textContent = list.totalItems;
            badge.classList.toggle('d-none', list.totalItems === 0);
        }
    } catch(e) {}
}

// Load Clan Roster
window.loadClanMembers = async function(clanId, isLeader = false) {
    const container = document.getElementById('clanMembersContainer');
    if (!container) return;
    container.innerHTML = '<div class="text-center py-4 text-secondary small"><i class="fa-solid fa-spinner fa-spin me-2"></i> Loading roster...</div>';

    try {
        let members = [];
        if (pb) {
            members = await pb.collection('clan_members').getFullList({
                filter: `clan_id = "${clanId}"`,
                sort: '-role,created'
            });
        }
        currentClanMembers = members;

        const countBadge = document.getElementById('clanRosterCountBadge');
        if (countBadge) countBadge.textContent = `${members.length} Member${members.length === 1 ? '' : 's'}`;

        if (!members || members.length === 0) {
            container.innerHTML = '<div class="text-secondary small text-center py-3">No members found</div>';
            return;
        }

        const currentUid = (currentUser && (currentUser.id || currentUser.uid)) || (pb && pb.authStore.model ? pb.authStore.model.id : null);

        let html = '';
        members.forEach(m => {
            const isMemberLeader = (m.role === 'leader');
            const isMe = (currentUid && m.user_id === currentUid);
            const avatar = m.user_avatar || 'https://images.unsplash.com/photo-1566492031773-4f4e44671857?w=150&auto=format&fit=crop&q=80';
            const name = m.username || 'Gamer';
            const rank = m.rank || (isMemberLeader ? 'Clan Master' : 'Member');

            html += `
                <div class="clan-member-row ${isMemberLeader ? 'is-leader' : ''}">
                    <div class="d-flex align-items-center">
                        <div class="clan-member-avatar-wrap" id="clan-avatar-wrap-${m.user_id}">
                            <img src="${avatar}" alt="${escapeHtml(name)}" class="clan-member-avatar" onerror="this.src='https://images.unsplash.com/photo-1566492031773-4f4e44671857?w=150&auto=format&fit=crop&q=80'">
                        </div>
                        <div class="clan-member-info">
                            <div class="clan-member-name">
                                ${escapeHtml(name)}
                                ${isMemberLeader ? '<span class="badge bg-warning bg-opacity-25 border border-warning text-warning small ms-1" style="font-size: 0.65rem;"><i class="fa-solid fa-crown me-1"></i>LEADER</span>' : ''}
                                ${isMe ? '<span class="badge bg-secondary small ms-1" style="font-size: 0.65rem;">YOU</span>' : ''}
                            </div>
                            <div class="clan-member-rank">${escapeHtml(rank)}</div>
                        </div>
                    </div>
                    
                    <div class="d-flex align-items-center gap-2">
                        ${isLeader && !isMemberLeader && !isMe ? `
                            <button class="btn-kick-member" onclick="kickClanMember('${m.id}', '${m.user_id}', '${escapeHtml(name)}')" title="Kick Member">
                                <i class="fa-solid fa-user-xmark me-1"></i> Kick
                            </button>
                        ` : ''}
                    </div>
                </div>
            `;
        });

        container.innerHTML = html;

    } catch(err) {
        console.error('[Clans] Error loading members:', err);
        container.innerHTML = '<div class="text-danger small text-center py-3">Error loading roster</div>';
    }
};

// Load In-Clan Real-Time Chat
window.loadClanChat = async function(clanId) {
    const chatContainer = document.getElementById('clanChatMessages');
    if (!chatContainer) return;
    chatContainer.innerHTML = '<div class="text-center py-4 text-secondary small"><i class="fa-solid fa-spinner fa-spin me-2"></i> Connecting to clan comms...</div>';

    // Cleanup previous subscription
    if (clanChatUnsubscribe) {
        try {
            if (typeof clanChatUnsubscribe === 'function') {
                clanChatUnsubscribe();
            } else {
                await pb.collection('clan_messages').unsubscribe('*');
            }
        } catch(e) {}
        clanChatUnsubscribe = null;
    }

    try {
        let messages = [];
        if (pb) {
            messages = await pb.collection('clan_messages').getFullList({
                filter: `clan_id = "${clanId}"`,
                sort: 'created'
            });
        }

        chatContainer.innerHTML = '';
        if (!messages || messages.length === 0) {
            chatContainer.innerHTML = `
                <div class="chat-bubble left announcement-bubble">
                    <span class="chat-sender-name"><i class="fa-solid fa-bullhorn text-warning me-1"></i> Clan Leader</span>
                    Welcome to the Clan Comms channel! Coordinate your matches and jump into voice call.
                </div>
            `;
        } else {
            const currentUid = (currentUser && (currentUser.id || currentUser.uid)) || (pb && pb.authStore.model ? pb.authStore.model.id : null);
            messages.forEach(msg => {
                const isMe = currentUid && (msg.user_id === currentUid);
                const isLeaderMsg = (msg.role === 'leader');
                const isAnnouncement = !!msg.is_announcement;
                const senderName = msg.username || 'ClanMate';

                chatContainer.insertAdjacentHTML('beforeend', `
                    <div class="chat-bubble ${isAnnouncement ? 'left announcement-bubble' : (isMe ? 'right' : 'left')}">
                        ${!isMe || isAnnouncement ? `
                            <span class="chat-sender-name">
                                ${isLeaderMsg ? '<span class="chat-leader-badge"><i class="fa-solid fa-crown"></i> LEADER</span>' : ''}
                                ${escapeHtml(senderName)}
                            </span>
                        ` : ''}
                        ${escapeHtml(msg.text || '')}
                    </div>
                `);
            });
            chatContainer.scrollTop = chatContainer.scrollHeight;
        }

        // Real-time SSE subscription to clan messages
        if (pb) {
            try {
                await pb.collection('clan_messages').subscribe('*', function(e) {
                    if (e.action === 'create' && e.record && window.currentClan && e.record.clan_id === window.currentClan.id) {
                        const msg = e.record;
                        const currentUid = (currentUser && (currentUser.id || currentUser.uid)) || (pb && pb.authStore.model ? pb.authStore.model.id : null);
                        const isMe = currentUid && (msg.user_id === currentUid);
                        const isLeaderMsg = (msg.role === 'leader');
                        const isAnnouncement = !!msg.is_announcement;
                        const senderName = msg.username || 'ClanMate';

                        chatContainer.insertAdjacentHTML('beforeend', `
                            <div class="chat-bubble ${isAnnouncement ? 'left announcement-bubble' : (isMe ? 'right' : 'left')}">
                                ${!isMe || isAnnouncement ? `
                                    <span class="chat-sender-name">
                                        ${isLeaderMsg ? '<span class="chat-leader-badge"><i class="fa-solid fa-crown"></i> LEADER</span>' : ''}
                                        ${escapeHtml(senderName)}
                                    </span>
                                ` : ''}
                                ${escapeHtml(msg.text || '')}
                            </div>
                        `);
                        chatContainer.scrollTop = chatContainer.scrollHeight;
                    }
                });
                clanChatUnsubscribe = () => pb.collection('clan_messages').unsubscribe('*');
            } catch(subErr) {
                console.warn('[Clans] SSE subscription fallback:', subErr);
            }
        }

    } catch(err) {
        console.error('[Clans] Error loading chat:', err);
        chatContainer.innerHTML = '<div class="text-danger small text-center py-3">Error loading chat</div>';
    }
};

// Send Clan Message
window.sendClanMessage = async function(e) {
    if (e && e.preventDefault) e.preventDefault();
    if (!window.currentClan || !pb) return;

    const input = document.getElementById('clanMsgInput');
    if (!input) return;
    const text = input.value.trim();
    if (!text) return;

    const currentUid = (currentUser && (currentUser.id || currentUser.uid)) || (pb && pb.authStore.model ? pb.authStore.model.id : 'anon_' + Math.random().toString(36).substring(2, 8));
    const currentName = (currentUser && (currentUser.name || currentUser.username)) || defaultProfile.name;
    const currentAvatar = (currentUser && (getPocketBaseAvatarUrl(currentUser) || currentUser.photoURL)) || defaultProfile.avatar;
    const isLeader = !!(window.myClanMembership && window.myClanMembership.role === 'leader') || (window.currentClan && window.currentClan.leader_id === currentUid);

    try {
        await pb.collection('clan_messages').create({
            clan_id: window.currentClan.id,
            user_id: currentUid,
            username: currentName,
            user_avatar: currentAvatar,
            role: isLeader ? 'leader' : 'member',
            text: text,
            is_announcement: false
        });
        input.value = '';
    } catch(err) {
        console.error('[Clans] Failed to send message:', err);
        showNotificationToast("Failed to send message");
    }
};

// ============================================================================
// CLANS DIRECTORY & EXPLORATION
// ============================================================================

window.showClansDirectory = async function() {
    const clubhouseEl = document.getElementById('clanClubhouseContainer');
    const directoryEl = document.getElementById('clanDirectoryContainer');
    const backBtn = document.getElementById('btnBackToMyClan');

    if (clubhouseEl) clubhouseEl.classList.add('d-none');
    if (directoryEl) directoryEl.classList.remove('d-none');
    if (backBtn) {
        backBtn.classList.toggle('d-none', !window.currentClan);
    }

    const grid = document.getElementById('clansGrid');
    if (grid) grid.innerHTML = '<div class="col-12 text-center py-5"><div class="spinner-border text-danger"></div></div>';

    try {
        let clans = [];
        if (pb) {
            clans = await pb.collection('clans').getFullList({ sort: '-member_count' });
        }
        window.clansCache = clans;
        renderClansGrid(clans);

        // Check for pending invitations received by this user
        await loadPendingClanInvites();

    } catch(err) {
        console.error('[Clans] Failed to fetch clans:', err);
        if (grid) grid.innerHTML = '<div class="col-12 text-center py-4 text-danger">Could not load clans directory.</div>';
    }
};

window.backToMyClan = function() {
    if (window.currentClan) {
        const clubhouseEl = document.getElementById('clanClubhouseContainer');
        const directoryEl = document.getElementById('clanDirectoryContainer');
        if (clubhouseEl) clubhouseEl.classList.remove('d-none');
        if (directoryEl) directoryEl.classList.add('d-none');
    }
};

function renderClansGrid(clans) {
    const grid = document.getElementById('clansGrid');
    if (!grid) return;

    if (!clans || clans.length === 0) {
        grid.innerHTML = `
            <div class="col-12 text-center py-5 text-secondary">
                <i class="fa-solid fa-shield-halved fs-1 mb-3 opacity-50"></i>
                <h5>No Clans Found</h5>
                <p class="small">Be the pioneer! Create your clan and lead your teammates.</p>
                <button class="btn btn-cta-create-clan rounded-pill px-4 py-2 fw-bold text-white shadow" onclick="openCreateClanModal()">
                    <i class="fa-solid fa-crown text-warning me-2"></i> Create Clan
                </button>
            </div>
        `;
        return;
    }

    const currentUid = (currentUser && (currentUser.id || currentUser.uid)) || (pb && pb.authStore.model ? pb.authStore.model.id : null);
    let html = '';

    clans.forEach(c => {
        const theme = c.theme || 'purple';
        const emblem = c.avatar || 'https://images.unsplash.com/photo-1579783900882-c0d3dad7b119?w=150&auto=format&fit=crop&q=80';
        const banner = c.banner || 'https://images.unsplash.com/photo-1542751371-adc38448a05e?w=800&auto=format&fit=crop&q=80';
        const isMyClan = (window.currentClan && window.currentClan.id === c.id);

        html += `
            <div class="col-lg-4 col-md-6">
                <div class="clan-card clan-theme-${theme}" style="--card-accent: var(--clan-accent); --card-glow: var(--clan-glow);">
                    <div class="clan-card-banner" style="background-image: url('${banner}');">
                        <div class="clan-card-banner-overlay"></div>
                    </div>
                    <div class="clan-card-emblem-wrap">
                        <img src="${emblem}" alt="${escapeHtml(c.name)}" class="clan-card-emblem" onerror="this.src='https://images.unsplash.com/photo-1579783900882-c0d3dad7b119?w=150&auto=format&fit=crop&q=80'">
                    </div>
                    <div class="clan-card-body">
                        <div class="clan-card-name-row">
                            <h4 class="clan-card-title">${escapeHtml(c.name)}</h4>
                            <span class="clan-tag-badge" style="font-size: 0.85rem;">[${escapeHtml(c.tag || 'CLAN')}]</span>
                        </div>
                        <div class="d-flex align-items-center gap-2 mb-2">
                            <span class="badge bg-dark border border-secondary text-secondary small"><i class="fa-solid fa-gamepad me-1"></i> ${escapeHtml(c.game || 'Valorant')}</span>
                            <span class="small text-secondary"><i class="fa-solid fa-crown text-warning me-1"></i> ${escapeHtml(c.leader_name || 'Leader')}</span>
                        </div>
                        <p class="clan-card-desc">${escapeHtml(c.description || 'Competitive syndicate ready for ranked scrims.')}</p>
                        <div class="clan-card-footer">
                            <span class="small text-secondary"><i class="fa-solid fa-users me-1"></i> ${c.member_count || 1} Members</span>
                            ${isMyClan ? `
                                <button class="btn btn-sm btn-outline-success rounded-pill px-3" onclick="loadMyClanHub('${c.id}')">
                                    <i class="fa-solid fa-house-chimney me-1"></i> Clubhouse
                                </button>
                            ` : `
                                <button class="btn btn-join-clan" onclick="requestToJoinClan('${c.id}', '${escapeHtml(c.name)}')">
                                    <i class="fa-solid fa-user-plus me-1"></i> Request to Join
                                </button>
                            `}
                        </div>
                    </div>
                </div>
            </div>
        `;
    });

    grid.innerHTML = html;
}

window.filterClans = function(query) {
    const q = (query || '').toLowerCase().trim();
    if (!q) {
        renderClansGrid(window.clansCache);
        return;
    }
    const filtered = window.clansCache.filter(c => {
        return (c.name && c.name.toLowerCase().includes(q)) ||
               (c.tag && c.tag.toLowerCase().includes(q)) ||
               (c.game && c.game.toLowerCase().includes(q));
    });
    renderClansGrid(filtered);
};

window.filterClansByGame = function(game, btn) {
    if (btn) {
        document.querySelectorAll('.clan-directory-header .filter-pill').forEach(p => p.classList.remove('active'));
        btn.classList.add('active');
    }
    if (game === 'all') {
        renderClansGrid(window.clansCache);
        return;
    }
    const filtered = window.clansCache.filter(c => {
        return (c.game && c.game.toLowerCase().includes(game.toLowerCase()));
    });
    renderClansGrid(filtered);
};

// Load Pending Invitations for player
async function loadPendingClanInvites() {
    const currentUid = (currentUser && (currentUser.id || currentUser.uid)) || (pb && pb.authStore.model ? pb.authStore.model.id : null);
    if (!currentUid || !pb) return;

    try {
        const list = await pb.collection('clan_requests').getFullList({
            filter: `user_id = "${currentUid}" && type = "clan_invite" && status = "pending"`,
            sort: '-created'
        });

        const section = document.getElementById('pendingClanInvitesSection');
        const grid = document.getElementById('clanInvitesGrid');
        if (!section || !grid) return;

        if (list.length === 0) {
            section.classList.add('d-none');
            grid.innerHTML = '';
            return;
        }

        section.classList.remove('d-none');
        let html = '';
        list.forEach(inv => {
            html += `
                <div class="col-md-6">
                    <div class="glass-box-panel d-flex align-items-center justify-content-between p-3 border border-warning border-opacity-50">
                        <div>
                            <span class="badge bg-warning bg-opacity-25 border border-warning text-warning small mb-1">CLAN INVITATION</span>
                            <h5 class="fw-bold text-white mb-0">${escapeHtml(inv.clan_name)} [${escapeHtml(inv.clan_tag || '')}]</h5>
                            <small class="text-secondary">You were invited by the Clan Leader</small>
                        </div>
                        <div class="d-flex gap-2">
                            <button class="btn btn-sm btn-success rounded-pill px-3 fw-bold" onclick="acceptClanInvite('${inv.id}', '${inv.clan_id}')">
                                <i class="fa-solid fa-check me-1"></i> Accept
                            </button>
                            <button class="btn btn-sm btn-outline-danger rounded-pill px-3" onclick="declineClanInvite('${inv.id}')">
                                <i class="fa-solid fa-xmark"></i>
                            </button>
                        </div>
                    </div>
                </div>
            `;
        });
        grid.innerHTML = html;

    } catch(e) {}
}

// ============================================================================
// CLAN CREATION (BECOME LEADER)
// ============================================================================

window.openCreateClanModal = function() {
    const modalEl = document.getElementById('createClanModal');
    if (modalEl && window.bootstrap) {
        const m = new bootstrap.Modal(modalEl);
        m.show();
    }
};

window.previewClanEmblem = function(val) {
    const customRow = document.getElementById('customClanAvatarRow');
    if (customRow) {
        customRow.classList.toggle('d-none', val !== 'custom');
    }
};

window.selectCreateClanTheme = function(themeName, el) {
    const picker = document.getElementById('createThemePicker');
    if (picker) {
        picker.querySelectorAll('.theme-option-card').forEach(c => c.classList.remove('active'));
    }
    if (el) el.classList.add('active');
    const input = document.getElementById('newClanTheme');
    if (input) input.value = themeName;
};

window.handleCreateClanSubmit = async function(e) {
    if (e && e.preventDefault) e.preventDefault();
    if (!pb) return;

    const name = document.getElementById('newClanName')?.value.trim();
    const tag = document.getElementById('newClanTag')?.value.trim().toUpperCase();
    const game = document.getElementById('newClanGame')?.value;
    const desc = document.getElementById('newClanDesc')?.value.trim();
    const theme = document.getElementById('newClanTheme')?.value || 'purple';

    const avatarSelect = document.getElementById('newClanAvatarSelect')?.value;
    let avatarUrl = avatarSelect;
    if (avatarSelect === 'custom') {
        avatarUrl = document.getElementById('newClanAvatarCustom')?.value.trim() || 'https://images.unsplash.com/photo-1579783900882-c0d3dad7b119?w=150&auto=format&fit=crop&q=80';
    }

    if (!name || !tag) {
        showNotificationToast("Please enter clan name and tag!");
        return;
    }

    const currentUid = (currentUser && (currentUser.id || currentUser.uid)) || (pb && pb.authStore.model ? pb.authStore.model.id : null);
    if (!currentUid) {
        showNotificationToast("Please log in to found a clan!");
        const loginModalEl = document.getElementById('loginModal');
        if (loginModalEl && window.bootstrap) {
            new bootstrap.Modal(loginModalEl).show();
        }
        return;
    }

    const currentName = (currentUser && (currentUser.name || currentUser.username)) || defaultProfile.name;
    const currentAvatar = (currentUser && (getPocketBaseAvatarUrl(currentUser) || currentUser.photoURL)) || defaultProfile.avatar;

    try {
        const submitBtn = document.getElementById('btnSubmitCreateClan');
        if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin me-2"></i> Founding Clan...';
        }

        // 1. Create Clan record
        const newClan = await pb.collection('clans').create({
            name: name,
            tag: tag,
            description: desc || 'Competitive syndicate ready for ranked scrims.',
            avatar: avatarUrl,
            theme: theme,
            leader_id: currentUid,
            leader_name: currentName,
            leader_avatar: currentAvatar,
            motd: 'Welcome to our clan! Hop into live voice call.',
            member_count: 1,
            game: game || 'Valorant'
        });

        // 2. Create Leader Membership record
        const membership = await pb.collection('clan_members').create({
            clan_id: newClan.id,
            user_id: currentUid,
            username: currentName,
            user_avatar: currentAvatar,
            role: 'leader',
            rank: 'Clan Leader',
            joined_at: new Date().toISOString()
        });

        // 3. Close modal
        const modalEl = document.getElementById('createClanModal');
        if (modalEl && window.bootstrap) {
            const m = bootstrap.Modal.getInstance(modalEl);
            if (m) m.hide();
        }

        showNotificationToast(`👑 Clan ${name} founded! You are now the Clan Leader.`);

        // 4. Load the newly created clan clubhouse
        await loadMyClanHub(newClan.id, membership);

    } catch(err) {
        console.error('[Clans] Creation error:', err);
        showNotificationToast("Failed to create clan. Please try again.");
    } finally {
        const submitBtn = document.getElementById('btnSubmitCreateClan');
        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.innerHTML = '<i class="fa-solid fa-crown text-warning me-2"></i> Create Clan & Become Leader';
        }
    }
};

// ============================================================================
// LEADER PERKS & ADMINISTRATIVE CONTROLS
// ============================================================================

// Theme Customizer Modal (Leader only)
window.openThemePickerModal = function() {
    if (!window.currentClan) return;
    const modalEl = document.getElementById('clanThemeModal');
    if (modalEl && window.bootstrap) {
        new bootstrap.Modal(modalEl).show();
    }
};

window.applyLeaderThemeChange = async function(themeName) {
    if (!window.currentClan || !pb) return;
    
    try {
        await pb.collection('clans').update(window.currentClan.id, {
            theme: themeName
        });
        window.currentClan.theme = themeName;

        const banner = document.getElementById('clanHeroBanner');
        if (banner) {
            banner.className = `clan-hero-banner mb-4 clan-theme-${themeName}`;
        }

        const modalEl = document.getElementById('clanThemeModal');
        if (modalEl && window.bootstrap) {
            const m = bootstrap.Modal.getInstance(modalEl);
            if (m) m.hide();
        }

        showNotificationToast(`✨ Clan theme transformed to ${themeName.toUpperCase()}!`);

    } catch(err) {
        console.error('[Clans] Failed to update theme:', err);
        showNotificationToast("Failed to update clan theme");
    }
};

// Review Join Requests Modal (Leader only)
window.openClanRequestsModal = async function() {
    if (!window.currentClan || !pb) return;

    const listContainer = document.getElementById('clanRequestsList');
    if (listContainer) listContainer.innerHTML = '<div class="text-center py-4 text-secondary small"><i class="fa-solid fa-spinner fa-spin me-2"></i> Loading requests...</div>';

    const modalEl = document.getElementById('clanRequestsModal');
    if (modalEl && window.bootstrap) {
        new bootstrap.Modal(modalEl).show();
    }

    try {
        const requests = await pb.collection('clan_requests').getFullList({
            filter: `clan_id = "${window.currentClan.id}" && type = "join_request" && status = "pending"`,
            sort: '-created'
        });

        if (!listContainer) return;

        if (requests.length === 0) {
            listContainer.innerHTML = '<div class="text-secondary small text-center py-4">No pending join requests.<br>Gamers can find and apply to your clan from the directory.</div>';
            return;
        }

        let html = '';
        requests.forEach(req => {
            const avatar = req.user_avatar || 'https://images.unsplash.com/photo-1566492031773-4f4e44671857?w=150&auto=format&fit=crop&q=80';
            const name = req.username || 'Gamer';

            html += `
                <div class="glass-box-panel d-flex align-items-center justify-content-between p-3 border border-secondary border-opacity-25" id="req-card-${req.id}">
                    <div class="d-flex align-items-center gap-3">
                        <img src="${avatar}" alt="${escapeHtml(name)}" class="rounded-circle border" width="40" height="40" style="object-fit:cover;">
                        <div>
                            <div class="fw-bold text-white">${escapeHtml(name)}</div>
                            <small class="text-secondary">Wants to join clan</small>
                        </div>
                    </div>
                    <div class="d-flex gap-2">
                        <button class="btn btn-sm btn-success rounded-pill px-3 py-1 fw-bold" onclick="acceptClanJoinRequest('${req.id}', '${req.user_id}', '${escapeHtml(name)}', '${avatar}')">
                            <i class="fa-solid fa-check me-1"></i> Accept
                        </button>
                        <button class="btn btn-sm btn-outline-danger rounded-pill px-3 py-1" onclick="declineClanJoinRequest('${req.id}')">
                            <i class="fa-solid fa-xmark"></i>
                        </button>
                    </div>
                </div>
            `;
        });
        listContainer.innerHTML = html;

    } catch(err) {
        console.error('[Clans] Failed to load requests:', err);
        if (listContainer) listContainer.innerHTML = '<div class="text-danger small text-center py-3">Error loading requests</div>';
    }
};

window.acceptClanJoinRequest = async function(reqId, applicantUserId, applicantName, applicantAvatar) {
    if (!window.currentClan || !pb) return;

    try {
        // 1. Mark request as accepted
        await pb.collection('clan_requests').update(reqId, { status: 'accepted' });

        // 2. Add to clan_members
        await pb.collection('clan_members').create({
            clan_id: window.currentClan.id,
            user_id: applicantUserId,
            username: applicantName,
            user_avatar: applicantAvatar,
            role: 'member',
            rank: 'Recruit',
            joined_at: new Date().toISOString()
        });

        // 3. Increment member_count
        window.currentClan.member_count = (window.currentClan.member_count || 1) + 1;
        await pb.collection('clans').update(window.currentClan.id, {
            member_count: window.currentClan.member_count
        });

        // 4. Update UI
        const card = document.getElementById(`req-card-${reqId}`);
        if (card) card.remove();

        showNotificationToast(`🎉 ${applicantName} accepted into the clan!`);
        updateLeaderRequestsBadge(window.currentClan.id);
        loadClanMembers(window.currentClan.id, true);

    } catch(err) {
        console.error('[Clans] Error accepting request:', err);
        showNotificationToast("Failed to accept request");
    }
};

window.declineClanJoinRequest = async function(reqId) {
    if (!pb) return;
    try {
        await pb.collection('clan_requests').update(reqId, { status: 'rejected' });
        const card = document.getElementById(`req-card-${reqId}`);
        if (card) card.remove();
        showNotificationToast("Request declined");
        if (window.currentClan) updateLeaderRequestsBadge(window.currentClan.id);
    } catch(err) {
        showNotificationToast("Failed to decline request");
    }
};

// Kick Clan Member (Leader only)
window.kickClanMember = async function(memberRecordId, memberUserId, memberName) {
    if (!window.currentClan || !pb) return;

    if (!confirm(`Are you sure you want to kick ${memberName} from ${window.currentClan.name}?`)) {
        return;
    }

    try {
        await pb.collection('clan_members').delete(memberRecordId);

        window.currentClan.member_count = Math.max(1, (window.currentClan.member_count || 2) - 1);
        await pb.collection('clans').update(window.currentClan.id, {
            member_count: window.currentClan.member_count
        });

        showNotificationToast(`👢 ${memberName} has been kicked from the clan.`);
        loadClanMembers(window.currentClan.id, true);

    } catch(err) {
        console.error('[Clans] Kick error:', err);
        showNotificationToast("Failed to kick member");
    }
};

// Invite Gamers Modal (Leader only)
window.openClanInviteModal = function() {
    if (!window.currentClan) return;
    const modalEl = document.getElementById('clanInviteModal');
    if (modalEl && window.bootstrap) {
        new bootstrap.Modal(modalEl).show();
        searchGamersToInvite('');
    }
};

window.searchGamersToInvite = async function(query) {
    const container = document.getElementById('clanInviteGamersList');
    if (!container || !pb) return;

    try {
        const users = await pb.collection('users').getFullList({ sort: '-created' });
        const existingMemberIds = new Set((currentClanMembers || []).map(m => m.user_id));
        const currentUid = (currentUser && (currentUser.id || currentUser.uid)) || (pb.authStore.model ? pb.authStore.model.id : null);
        existingMemberIds.add(currentUid);

        const q = (query || '').toLowerCase().trim();
        const eligible = users.filter(u => {
            if (existingMemberIds.has(u.id)) return false;
            if (!q) return true;
            return (u.name && u.name.toLowerCase().includes(q)) || (u.username && u.username.toLowerCase().includes(q));
        });

        if (eligible.length === 0) {
            container.innerHTML = '<div class="text-secondary small text-center py-4">No new gamers found to invite.</div>';
            return;
        }

        let html = '';
        eligible.forEach(u => {
            const avatar = getPocketBaseAvatarUrl(u);
            const name = u.name || u.username || 'Gamer';

            html += `
                <div class="glass-box-panel d-flex align-items-center justify-content-between p-3 border border-secondary border-opacity-25">
                    <div class="d-flex align-items-center gap-3">
                        <img src="${avatar}" alt="${escapeHtml(name)}" class="rounded-circle border" width="40" height="40" style="object-fit:cover;">
                        <div>
                            <div class="fw-bold text-white">${escapeHtml(name)}</div>
                            <small class="text-secondary">@${escapeHtml(u.username || 'gamer')}</small>
                        </div>
                    </div>
                    <button class="btn btn-sm btn-outline-success rounded-pill px-3 py-1 fw-bold" onclick="sendClanInvite('${u.id}', '${escapeHtml(name)}', '${avatar}', this)">
                        <i class="fa-solid fa-paper-plane me-1"></i> Send Invite
                    </button>
                </div>
            `;
        });

        container.innerHTML = html;

    } catch(err) {
        console.error('[Clans] Invite search error:', err);
    }
};

window.sendClanInvite = async function(targetUserId, targetUsername, targetAvatar, btn) {
    if (!window.currentClan || !pb) return;

    try {
        await pb.collection('clan_requests').create({
            clan_id: window.currentClan.id,
            clan_name: window.currentClan.name,
            clan_tag: window.currentClan.tag,
            user_id: targetUserId,
            username: targetUsername,
            user_avatar: targetAvatar,
            type: 'clan_invite',
            status: 'pending'
        });

        if (btn) {
            btn.disabled = true;
            btn.className = 'btn btn-sm btn-outline-secondary rounded-pill px-3 py-1';
            btn.innerHTML = '<i class="fa-solid fa-check me-1"></i> Invited';
        }

        showNotificationToast(`📨 Clan invitation sent to ${targetUsername}!`);

    } catch(err) {
        console.error('[Clans] Failed to send invite:', err);
        showNotificationToast("Failed to send invite");
    }
};

// Broadcast MOTD Announcement (Leader only)
window.promptClanMOTD = async function() {
    if (!window.currentClan || !pb) return;

    const currentMotd = window.currentClan.motd || '';
    const newMotd = prompt("Broadcast Clan Announcement (MOTD):", currentMotd);
    if (newMotd === null || !newMotd.trim()) return;

    try {
        await pb.collection('clans').update(window.currentClan.id, {
            motd: newMotd.trim()
        });
        window.currentClan.motd = newMotd.trim();

        const motdTextEl = document.getElementById('clanMotdText');
        if (motdTextEl) motdTextEl.textContent = newMotd.trim();

        // Also post an announcement message to clan comms chat
        const currentUid = (currentUser && (currentUser.id || currentUser.uid)) || (pb.authStore.model ? pb.authStore.model.id : 'anon');
        const currentName = (currentUser && (currentUser.name || currentUser.username)) || 'Clan Leader';
        const currentAvatar = (currentUser && (getPocketBaseAvatarUrl(currentUser) || currentUser.photoURL)) || defaultProfile.avatar;

        await pb.collection('clan_messages').create({
            clan_id: window.currentClan.id,
            user_id: currentUid,
            username: currentName,
            user_avatar: currentAvatar,
            role: 'leader',
            text: `📢 ANNOUNCEMENT: ${newMotd.trim()}`,
            is_announcement: true
        });

        showNotificationToast("📢 Clan MOTD broadcasted!");

    } catch(err) {
        console.error('[Clans] Failed to update MOTD:', err);
        showNotificationToast("Failed to update MOTD");
    }
};

// Leave Clan (Members only)
window.leaveCurrentClan = async function() {
    if (!window.currentClan || !pb) return;

    if (!confirm(`Are you sure you want to leave ${window.currentClan.name}?`)) {
        return;
    }

    const currentUid = (currentUser && (currentUser.id || currentUser.uid)) || (pb && pb.authStore.model ? pb.authStore.model.id : null);
    if (!currentUid) return;

    try {
        // Disconnect voice if in clan call
        if (VoiceState.activeChannel && VoiceState.activeChannel.startsWith('clan_')) {
            await window.leaveVoiceChannel(true);
        }

        const list = await pb.collection('clan_members').getList(1, 1, {
            filter: `clan_id = "${window.currentClan.id}" && user_id = "${currentUid}"`
        });

        if (list.items.length > 0) {
            await pb.collection('clan_members').delete(list.items[0].id);
        }

        window.currentClan.member_count = Math.max(1, (window.currentClan.member_count || 2) - 1);
        await pb.collection('clans').update(window.currentClan.id, {
            member_count: window.currentClan.member_count
        });

        window.currentClan = null;
        window.myClanMembership = null;

        showNotificationToast("You have left the clan.");
        await showClansDirectory();

    } catch(err) {
        console.error('[Clans] Leave error:', err);
        showNotificationToast("Failed to leave clan");
    }
};

// Player Action: Request to Join Clan
window.requestToJoinClan = async function(clanId, clanName) {
    if (!pb) return;

    const currentUid = (currentUser && (currentUser.id || currentUser.uid)) || (pb && pb.authStore.model ? pb.authStore.model.id : null);
    if (!currentUid) {
        showNotificationToast("Please log in to join a clan!");
        const loginModalEl = document.getElementById('loginModal');
        if (loginModalEl && window.bootstrap) {
            new bootstrap.Modal(loginModalEl).show();
        }
        return;
    }

    const currentName = (currentUser && (currentUser.name || currentUser.username)) || defaultProfile.name;
    const currentAvatar = (currentUser && (getPocketBaseAvatarUrl(currentUser) || currentUser.photoURL)) || defaultProfile.avatar;

    try {
        // Check if already requested
        const existing = await pb.collection('clan_requests').getList(1, 1, {
            filter: `clan_id = "${clanId}" && user_id = "${currentUid}" && type = "join_request" && status = "pending"`
        });

        if (existing.items.length > 0) {
            showNotificationToast("Join request already pending review by Clan Leader!");
            return;
        }

        await pb.collection('clan_requests').create({
            clan_id: clanId,
            clan_name: clanName || 'Clan',
            user_id: currentUid,
            username: currentName,
            user_avatar: currentAvatar,
            type: 'join_request',
            status: 'pending'
        });

        showNotificationToast(`🚀 Request sent to the Leader of ${clanName}!`);

    } catch(err) {
        console.error('[Clans] Request join error:', err);
        showNotificationToast("Failed to submit join request");
    }
};

// Player Action: Accept / Decline Clan Invitation
window.acceptClanInvite = async function(inviteId, clanId) {
    if (!pb || !inviteId || !clanId) return;

    const currentUid = (currentUser && (currentUser.id || currentUser.uid)) || (pb && pb.authStore.model ? pb.authStore.model.id : null);
    if (!currentUid) return;

    const currentName = (currentUser && (currentUser.name || currentUser.username)) || defaultProfile.name;
    const currentAvatar = (currentUser && (getPocketBaseAvatarUrl(currentUser) || currentUser.photoURL)) || defaultProfile.avatar;

    try {
        await pb.collection('clan_requests').update(inviteId, { status: 'accepted' });

        const membership = await pb.collection('clan_members').create({
            clan_id: clanId,
            user_id: currentUid,
            username: currentName,
            user_avatar: currentAvatar,
            role: 'member',
            rank: 'Recruit',
            joined_at: new Date().toISOString()
        });

        const clan = await pb.collection('clans').getOne(clanId);
        await pb.collection('clans').update(clanId, {
            member_count: (clan.member_count || 1) + 1
        });

        showNotificationToast(`🎉 Welcome to ${clan.name}!`);
        await loadMyClanHub(clanId, membership);

    } catch(err) {
        console.error('[Clans] Accept invite error:', err);
        showNotificationToast("Failed to accept invitation");
    }
};

window.declineClanInvite = async function(inviteId) {
    if (!pb || !inviteId) return;
    try {
        await pb.collection('clan_requests').update(inviteId, { status: 'rejected' });
        showNotificationToast("Invitation declined");
        loadPendingClanInvites();
    } catch(err) {
        showNotificationToast("Failed to decline invite");
    }
};

window.initClansSync = async function() {
    // Background polling/SSE for real-time join requests for clan leaders
    const currentUid = (currentUser && (currentUser.id || currentUser.uid)) || (pb && pb.authStore.model ? pb.authStore.model.id : null);
    if (!currentUid || !pb) return;

    try {
        if (window.currentClan && window.currentClan.leader_id === currentUid) {
            updateLeaderRequestsBadge(window.currentClan.id);
        }
    } catch(e) {}
};
if (typeof document !== 'undefined') {
    const initApp = async () => {
        initPocketBaseAuth();
        await initPocketBasePresence();
        await initLobbiesSync();
        await initSquadRequestsSync();
        await initDirectMessagesSync();
        await initClansSync();
        setUserPresence(document.visibilityState === 'visible' ? 'Online' : 'Away');
        updateGlobalOnlineCounter();
        setupPostDragAndDrop();
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initApp);
    } else {
        initApp();
    }
}
// game.js — Chess multiplayer client
(function() {
  'use strict';

  // ─── Piece symbols ───────────────────────────────────────────────────────────
  // All pieces use filled symbols — color is applied via CSS class
  const SYMBOLS = {
    K:'♚', Q:'♛', R:'♜', B:'♝', N:'♞', P:'♟',
    k:'♚', q:'♛', r:'♜', b:'♝', n:'♞', p:'♟'
  };
  const PIECE_NAMES = { k:'King', q:'Queen', r:'Rook', b:'Bishop', n:'Knight', p:'Pawn' };

  // ─── State ────────────────────────────────────────────────────────────────────
  let socket = null;
  let myColor = null;
  let myPlayerId = null;
  let mySessionId = null;
  let myName = null;
  let roomId = null;
  let gameState = null;
  let players = {};
  let selectedSq = null;
  let legalMoves = [];
  let lastMove = null;
  let awaitingPromotion = null;
  let myPlayAgainVoted = false;

  // ─── DOM helpers ─────────────────────────────────────────────────────────────
  const $ = id => document.getElementById(id);
  const roomIdFromURL = () => location.pathname.split('/').filter(Boolean).pop()?.toUpperCase();

  // ─── Initialise ──────────────────────────────────────────────────────────────
  document.addEventListener('DOMContentLoaded', () => {
    roomId = roomIdFromURL();
    if (!roomId) { location.href = '/'; return; }

    $('room-code-display').textContent = roomId;
    $('share-url-val').textContent = location.href;

    // Try restoring session
    const savedSession = loadSession();
    const pendingName = sessionStorage.getItem('pendingName');
    sessionStorage.removeItem('pendingName');

    if (savedSession && savedSession.roomId === roomId) {
      mySessionId = savedSession.sessionId;
      myName = savedSession.playerName;
      connectSocket(savedSession.playerName, savedSession.sessionId);
    } else if (pendingName) {
      connectSocket(pendingName, null);
    } else {
      showNameModal();
    }
  });

  function loadSession() {
    try { return JSON.parse(localStorage.getItem('chessSession_' + roomIdFromURL())); }
    catch { return null; }
  }

  function saveSession(data) {
    try { localStorage.setItem('chessSession_' + roomId, JSON.stringify(data)); }
    catch {}
  }

  function clearSession() {
    try { localStorage.removeItem('chessSession_' + roomId); }
    catch {}
  }

  // ─── Name modal ──────────────────────────────────────────────────────────────
  function showNameModal() {
    const overlay = $('name-modal-overlay');
    overlay.classList.add('visible');
    setTimeout(() => $('name-input').focus(), 50);
  }

  window.submitName = function() {
    const name = $('name-input').value.trim();
    if (!name) { $('name-input').focus(); return; }
    $('name-modal-overlay').classList.remove('visible');
    connectSocket(name, null);
  };

  $('name-input') && $('name-input').addEventListener('keydown', e => {
    if (e.key === 'Enter') window.submitName();
  });

  // ─── Socket connection ────────────────────────────────────────────────────────
  function connectSocket(playerName, sessionId) {
    socket = io({ transports: ['websocket', 'polling'] });

    socket.on('connect', () => {
      socket.emit('join_game', { roomId, playerName, sessionId });
    });

    socket.on('disconnect', () => showToast('Connection lost — reconnecting...', 'error'));
    socket.on('reconnect', () => {
      showToast('Reconnected!', 'success');
      socket.emit('join_game', { roomId, playerName: myName, sessionId: mySessionId });
    });

    socket.on('error_msg', ({ message }) => {
      showToast(message, 'error');
      clearSession();
      setTimeout(() => location.href = '/', 3000);
    });

    socket.on('game_full', ({ message }) => {
      showFullModal(message);
    });

    socket.on('game_joined', data => {
      myColor = data.color;
      myPlayerId = data.playerId;
      mySessionId = data.sessionId;
      myName = data.playerName;
      gameState = data.game;

      saveSession({ roomId, sessionId: mySessionId, playerName: myName });

      data.players.forEach(p => { players[p.id] = p; });
      renderAll();

      if (gameState.status === 'waiting') {
        showWaitingRoom();
      } else {
        hideWaitingRoom();
        renderBoard();
        updateStatusBanner();
      }
    });

    socket.on('player_joined', data => {
      data.players.forEach(p => { players[p.id] = p; });
      showToast(`${data.playerName} joined as ${data.color}!`, 'success');
    });

    socket.on('game_started', data => {
      gameState.turn = data.turn;
      gameState.status = 'playing';
      data.players.forEach(p => { players[p.id] = p; });
      hideWaitingRoom();
      renderAll();
      showToast('Game started! ' + (data.turn === myColor ? "Your turn!" : `${getOpponentName()}'s turn.`), 'info');
    });

    socket.on('move_made', data => {
      gameState.board = data.board;
      gameState.turn = data.turn;
      gameState.status = data.status;
      gameState.winner = data.winner;
      gameState.draw = data.draw;
      gameState.enPassantTarget = data.enPassantTarget;
      gameState.castlingRights = data.castlingRights;
      gameState.inCheck = data.inCheck;
      gameState.moves.push(data.move);

      lastMove = { from: data.move.from, to: data.move.to };
      selectedSq = null;
      legalMoves = [];

      renderBoard();
      renderMoveHistory();
      updatePlayerStrips();
      updateStatusBanner();

      if (data.check && !data.checkmate) showToast('Check!', 'warn');
    });

    socket.on('invalid_move', ({ message }) => {
      showToast(message, 'error');
      selectedSq = null; legalMoves = [];
      renderBoard();
    });

    socket.on('promotion_needed', data => {
      awaitingPromotion = { row: data.row, col: data.col, color: data.color };
      if (data.color === myColor) {
        showPromotionModal(data.color);
      }
    });

    socket.on('promotion_complete', data => {
      gameState.board = data.board;
      gameState.status = data.status;
      gameState.winner = data.winner;
      gameState.draw = data.draw;
      gameState.inCheck = data.inCheck;
      if (data.moves) gameState.moves = data.moves;
      awaitingPromotion = null;

      renderBoard();
      renderMoveHistory();
      updatePlayerStrips();
      updateStatusBanner();
    });

    socket.on('game_ended', data => {
      gameState.status = 'ended';
      gameState.winner = data.winner;
      gameState.draw = data.draw;
      renderBoard();
      updatePlayerStrips();
      updateStatusBanner();
      setTimeout(() => showGameEndModal(data), 800);
    });

    socket.on('player_reconnected', ({ playerName }) => {
      Object.values(players).forEach(p => { if(p.name===playerName) p.connected=true; });
      updatePlayerStrips();
      hideDcBanner();
      showToast(`${playerName} reconnected`, 'success');
    });

    socket.on('player_disconnected', ({ playerName }) => {
      Object.values(players).forEach(p => { if(p.name===playerName) p.connected=false; });
      updatePlayerStrips();
      showDcBanner(`${playerName} disconnected — waiting for reconnect (60s)...`);
      showToast(`${playerName} disconnected`, 'warn');
    });

    socket.on('play_again_vote', ({ playerName, votes }) => {
      if (votes < 2) showToast(`${playerName} wants to play again! Click "Play Again" to accept.`, 'info');
    });

    socket.on('game_reset', data => {
      gameState = data.game;
      data.players.forEach(p => {
        if (p.id === myPlayerId) myColor = p.color;
        players[p.id] = p;
      });
      lastMove = null; selectedSq = null; legalMoves = [];
      myPlayAgainVoted = false;
      hideModal('game-end-modal-overlay');
      renderAll();
      showToast('New game started! Colors swapped.', 'success');
    });

    socket.on('draw_offered', ({ playerName }) => {
      showDrawBanner(playerName);
    });

    socket.on('draw_declined', ({ playerName }) => {
      showToast(`${playerName} declined the draw offer.`, 'info');
    });
  }

  // ─── Render ───────────────────────────────────────────────────────────────────
  function renderAll() {
    renderBoard();
    renderMoveHistory();
    updatePlayerStrips();
    updateStatusBanner();
  }

  function renderBoard() {
    const board = $('chess-board');
    if (!board || !gameState?.board) return;

    const flipped = myColor === 'black';
    const b = gameState.board;

    let html = '';
    for (let ri = 0; ri < 8; ri++) {
      for (let ci = 0; ci < 8; ci++) {
        const row = flipped ? 7 - ri : ri;
        const col = flipped ? 7 - ci : ci;
        const isLight = (row + col) % 2 === 0;
        const piece = b[row][col];
        const isSelected = selectedSq && selectedSq[0]===row && selectedSq[1]===col;
        const isLegal = legalMoves.some(([r,c])=>r===row&&c===col);
        const isLast = lastMove && (
          (lastMove.from[0]===row&&lastMove.from[1]===col) ||
          (lastMove.to[0]===row&&lastMove.to[1]===col)
        );
        const isCheck = gameState.inCheck && piece &&
          piece.toLowerCase()==='k' &&
          ChessEngine.pieceColor(piece) === gameState.inCheck;

        const classes = ['sq',
          isLight ? 'light' : 'dark',
          isSelected ? 'selected' : '',
          isLegal ? 'legal' : '',
          isLast && !isSelected ? 'last-move' : '',
          isCheck ? 'in-check-sq' : '',
          isLegal && piece ? 'has-piece' : ''
        ].filter(Boolean).join(' ');

        // Coordinates
        let coordFile = '', coordRank = '';
        if (ri === 7) coordFile = `<span class="coord-file">${'abcdefgh'[col]}</span>`;
        if (ci === 0) coordRank = `<span class="coord-rank">${8 - row}</span>`;

        const pieceColorClass = piece ? (piece === piece.toUpperCase() ? 'piece-white' : 'piece-black') : '';
        const pieceHtml = piece ? `<span class="piece ${pieceColorClass}">${SYMBOLS[piece] || piece}</span>` : '';

        html += `<div class="${classes}" data-row="${row}" data-col="${col}">${coordRank}${coordFile}${pieceHtml}</div>`;
      }
    }
    board.innerHTML = html;

    // Attach click handlers
    board.querySelectorAll('.sq').forEach(sq => {
      sq.addEventListener('click', () => handleSquareClick(
        parseInt(sq.dataset.row), parseInt(sq.dataset.col)
      ));
    });
  }

  function handleSquareClick(row, col) {
    if (!gameState || gameState.status !== 'playing') return;
    if (gameState.turn !== myColor) return;
    if (awaitingPromotion) return;

    const piece = gameState.board[row][col];

    if (selectedSq) {
      const [sr, sc] = selectedSq;

      // Clicked a legal move target
      if (legalMoves.some(([r,c])=>r===row&&c===col)) {
        const movingPiece = gameState.board[sr][sc];
        const isPawnPromotion = movingPiece?.toLowerCase()==='p' &&
          ((myColor==='white'&&row===0)||(myColor==='black'&&row===7));

        if (isPawnPromotion) {
          awaitingPromotion = { from: [sr,sc], to: [row,col] };
          showPromotionModal(myColor);
          return;
        }

        sendMove([sr,sc], [row,col]);
        selectedSq = null; legalMoves = [];
        renderBoard();
        return;
      }

      // Clicked own piece — re-select
      if (piece && ChessEngine.pieceColor(piece) === myColor) {
        selectedSq = [row, col];
        legalMoves = ChessEngine.getLegalMoves(gameState.board, row, col, gameState);
        renderBoard();
        return;
      }

      // Clicked elsewhere — deselect
      selectedSq = null; legalMoves = [];
      renderBoard();
      return;
    }

    // Select own piece
    if (piece && ChessEngine.pieceColor(piece) === myColor) {
      selectedSq = [row, col];
      legalMoves = ChessEngine.getLegalMoves(gameState.board, row, col, gameState);
      renderBoard();
    }
  }

  function sendMove(from, to, promotion) {
    socket.emit('make_move', { roomId, sessionId: mySessionId, from, to, promotion: promotion || null });
  }

  // ─── Move history ─────────────────────────────────────────────────────────────
  function renderMoveHistory() {
    const container = $('move-history');
    if (!container || !gameState) return;
    const moves = gameState.moves || [];
    if (!moves.length) { container.innerHTML = '<div style="color:var(--text-muted);font-size:0.8rem;text-align:center;padding:10px">No moves yet</div>'; return; }

    let html = '';
    for (let i = 0; i < moves.length; i += 2) {
      const wm = moves[i];
      const bm = moves[i+1];
      const num = Math.floor(i/2) + 1;

      // Determine which notation is which (white goes first or second depending on who started)
      // We track by player color
      const wmCell = `<span class="move-cell white-move${i===moves.length-1||i+1>moves.length-1?'':(bm?'':' highlight')}" title="${wm.playerName}: ${wm.piece} ${coordStr(wm.from)}→${coordStr(wm.to)}">${wm.notation}</span>`;
      const bmCell = bm ? `<span class="move-cell black-move" title="${bm.playerName}: ${bm.piece} ${coordStr(bm.from)}→${coordStr(bm.to)}">${bm.notation}</span>` : '<span class="move-cell"></span>';

      html += `<div class="move-pair"><span class="move-num">${num}.</span>${wmCell}${bmCell}</div>`;
    }
    container.innerHTML = html;
    container.scrollTop = container.scrollHeight;
  }

  function coordStr([row,col]) { return 'abcdefgh'[col]+(8-row); }

  // ─── Player strips ────────────────────────────────────────────────────────────
  function updatePlayerStrips() {
    if (!gameState) return;
    const myPlayer = Object.values(players).find(p => p.id === myPlayerId);
    const opPlayer = Object.values(players).find(p => p.id !== myPlayerId);

    updateStrip('my-strip', myPlayer, myColor, true);
    updateStrip('op-strip', opPlayer, opPlayer?.color || (myColor==='white'?'black':'white'), false);
  }

  function updateStrip(stripId, player, color, isMe) {
    const strip = $(stripId);
    if (!strip) return;

    const isActive = gameState?.turn === color && gameState?.status === 'playing';
    const inCheck = gameState?.inCheck === color;

    strip.className = 'player-strip' + (isActive ? ' active-turn' : '') + (inCheck ? ' in-check' : '');

    const avatar = strip.querySelector('.player-avatar');
    const nameEl = strip.querySelector('.player-name');
    const metaEl = strip.querySelector('.player-meta');
    const dot = strip.querySelector('.status-dot');
    const captured = strip.querySelector('.captured-pieces');

    if (avatar) avatar.textContent = color === 'white' ? '♙' : '♟';
    if (nameEl) nameEl.textContent = player ? player.name : (isMe ? 'You' : 'Waiting...');
    if (metaEl) metaEl.textContent = color.charAt(0).toUpperCase() + color.slice(1) + (isMe ? ' (You)' : '');
    if (dot) dot.className = 'status-dot' + (player?.connected !== false ? ' online' : '');
    if (captured) captured.innerHTML = getCapturedPieces(color);
  }

  function getCapturedPieces(color) {
    if (!gameState?.moves) return '';
    const opp = color === 'white' ? 'black' : 'white';
    // Pieces captured BY this color (opponent's pieces)
    const captured = gameState.moves
      .filter(m => {
        const moverColor = Object.values(players).find(p=>p.id===m.playerId)?.color;
        return moverColor === color && m.captured;
      })
      .map(m => SYMBOLS[m.captured] || '');
    return captured.join('');
  }

  // ─── Status banner ────────────────────────────────────────────────────────────
  function updateStatusBanner() {
    const banner = $('status-banner');
    if (!banner || !gameState) return;

    if (gameState.status === 'waiting') {
      banner.textContent = 'Waiting for opponent...';
      banner.className = 'status-banner waiting';
      return;
    }
    if (gameState.status === 'ended') {
      if (gameState.draw) banner.textContent = 'Game drawn.';
      else if (gameState.winner === myColor) banner.textContent = '🏆 You won!';
      else banner.textContent = 'You lost.';
      banner.className = 'status-banner';
      return;
    }
    if (gameState.inCheck === myColor) {
      banner.textContent = '⚠ You are in check!';
      banner.className = 'status-banner check';
      return;
    }
    if (gameState.inCheck && gameState.inCheck !== myColor) {
      banner.textContent = `${getOpponentName()} is in check!`;
      banner.className = 'status-banner your-turn';
      return;
    }
    if (gameState.turn === myColor) {
      banner.textContent = 'Your Turn';
      banner.className = 'status-banner your-turn';
    } else {
      banner.textContent = `Waiting for ${getOpponentName()}...`;
      banner.className = 'status-banner waiting';
    }
  }

  function getOpponentName() {
    const op = Object.values(players).find(p => p.id !== myPlayerId);
    return op?.name || 'Opponent';
  }

  // ─── Waiting room ─────────────────────────────────────────────────────────────
  function showWaitingRoom() {
    $('waiting-overlay').style.display = 'flex';
  }
  function hideWaitingRoom() {
    $('waiting-overlay').style.display = 'none';
  }

  // ─── Promotion modal ──────────────────────────────────────────────────────────
  function showPromotionModal(color) {
    const pieces = ['q','r','b','n'];
    const html = pieces.map(p => {
      const sym = SYMBOLS[color==='white' ? p.toUpperCase() : p];
      return `<button class="promo-btn" onclick="window.choosePromotion('${p}')" title="${PIECE_NAMES[p]}">${sym}</button>`;
    }).join('');
    $('promotion-choices').innerHTML = html;
    $('promotion-modal-overlay').classList.add('visible');
  }

  window.choosePromotion = function(piece) {
    $('promotion-modal-overlay').classList.remove('visible');
    if (awaitingPromotion?.from) {
      // Client-side pending promotion (player clicked before server responded)
      sendMove(awaitingPromotion.from, awaitingPromotion.to, piece);
      awaitingPromotion = null;
    } else if (awaitingPromotion) {
      // Server already moved the pawn, just send choice
      socket.emit('promotion_choice', { roomId, sessionId: mySessionId, piece });
      awaitingPromotion = null;
    }
  };

  // ─── Game end modal ───────────────────────────────────────────────────────────
  function showGameEndModal(data) {
    const isWinner = !data.draw && data.winner === myColor;
    const isDraw = data.draw;

    $('result-icon').textContent = isDraw ? '🤝' : isWinner ? '🏆' : '💀';
    $('result-title').textContent = isDraw ? 'Draw!' : isWinner ? 'You Won!' : 'You Lost!';

    let subtitle = '';
    if (data.resignedPlayer) subtitle = `${data.resignedPlayer} resigned.`;
    else if (data.disconnectedPlayer) subtitle = `${data.disconnectedPlayer} disconnected.`;
    else if (data.winner) subtitle = `${data.winnerName} wins by checkmate!`;
    else subtitle = 'Stalemate — no legal moves.';
    $('result-subtitle').textContent = subtitle;

    $('stat-moves').textContent = data.totalMoves || 0;
    $('stat-time').textContent = formatDuration(data.duration || 0);

    $('game-end-modal-overlay').classList.add('visible');
    myPlayAgainVoted = false;
  }

  function formatDuration(secs) {
    const m = Math.floor(secs/60), s = secs%60;
    return `${m}:${String(s).padStart(2,'0')}`;
  }

  window.requestPlayAgain = function() {
    if (myPlayAgainVoted) return;
    myPlayAgainVoted = true;
    socket.emit('play_again', { roomId, sessionId: mySessionId });
    $('play-again-btn').textContent = 'Waiting for opponent...';
    $('play-again-btn').disabled = true;
    showToast('Play again request sent!', 'info');
  };

  window.goHome = function() {
    clearSession();
    location.href = '/';
  };

  // ─── Action buttons ───────────────────────────────────────────────────────────
  window.offerDraw = function() {
    if (!gameState || gameState.status !== 'playing') return;
    socket.emit('offer_draw', { roomId, sessionId: mySessionId });
    showToast('Draw offer sent.', 'info');
  };

  window.resign = function() {
    if (!gameState || gameState.status !== 'playing') return;
    if (!confirm('Are you sure you want to resign?')) return;
    socket.emit('resign', { roomId, sessionId: mySessionId });
  };

  window.copyURL = function() {
    navigator.clipboard.writeText(location.href).then(() => showToast('Link copied!', 'success'));
  };

  window.copyShareURL = function() {
    navigator.clipboard.writeText(location.href).then(() => showToast('Link copied!', 'success'));
  };

  // ─── Draw banner ──────────────────────────────────────────────────────────────
  function showDrawBanner(playerName) {
    $('draw-banner-text').textContent = `${playerName} offers a draw.`;
    $('draw-offer-banner').classList.add('visible');
  }

  window.acceptDraw = function() {
    $('draw-offer-banner').classList.remove('visible');
    socket.emit('respond_draw', { roomId, sessionId: mySessionId, accept: true });
  };

  window.declineDraw = function() {
    $('draw-offer-banner').classList.remove('visible');
    socket.emit('respond_draw', { roomId, sessionId: mySessionId, accept: false });
  };

  // ─── Disconnect banner ────────────────────────────────────────────────────────
  function showDcBanner(msg) {
    $('dc-banner').textContent = msg;
    $('dc-banner').classList.add('visible');
  }
  function hideDcBanner() {
    $('dc-banner').classList.remove('visible');
  }

  // ─── Toast ─────────────────────────────────────────────────────────────────────
  function showToast(msg, type = 'info') {
    const container = $('toast-container');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = msg;
    container.appendChild(toast);
    requestAnimationFrame(() => toast.classList.add('show'));
    setTimeout(() => {
      toast.classList.remove('show');
      setTimeout(() => toast.remove(), 300);
    }, 3500);
  }

  // ─── Modal helpers ────────────────────────────────────────────────────────────
  function hideModal(id) {
    const el = $(id);
    if (el) el.classList.remove('visible');
  }
})();

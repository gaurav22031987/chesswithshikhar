const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const { v4: uuidv4 } = require('uuid');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());

const rooms = new Map();

function generateRoomId() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let id = '';
  for (let i = 0; i < 8; i++) id += chars[Math.floor(Math.random() * chars.length)];
  return id;
}

function getInitialBoard() {
  return [
    ['r','n','b','q','k','b','n','r'],
    ['p','p','p','p','p','p','p','p'],
    [null,null,null,null,null,null,null,null],
    [null,null,null,null,null,null,null,null],
    [null,null,null,null,null,null,null,null],
    [null,null,null,null,null,null,null,null],
    ['P','P','P','P','P','P','P','P'],
    ['R','N','B','Q','K','B','N','R']
  ];
}

function createGameState() {
  return {
    board: getInitialBoard(),
    turn: null,
    moves: [],
    status: 'waiting',
    winner: null,
    draw: false,
    startTime: null,
    endTime: null,
    playAgainVotes: [],
    enPassantTarget: null,
    castlingRights: {
      white: { kingSide: true, queenSide: true },
      black: { kingSide: true, queenSide: true }
    },
    promotionPending: null,
    inCheck: null
  };
}

function createRoom(roomId) {
  return { id: roomId, players: [], game: createGameState(), disconnectTimers: {} };
}

// ─── Chess Engine ────────────────────────────────────────────────────────────

function pieceColor(piece) {
  if (!piece) return null;
  return piece === piece.toUpperCase() ? 'white' : 'black';
}

function getAttackSquares(board, row, col) {
  const piece = board[row][col];
  if (!piece) return [];
  const color = pieceColor(piece);
  const pl = piece.toLowerCase();
  const attacks = [];

  const slide = (dr, dc) => {
    let r = row + dr, c = col + dc;
    while (r >= 0 && r <= 7 && c >= 0 && c <= 7) {
      attacks.push([r, c]);
      if (board[r][c]) break;
      r += dr; c += dc;
    }
  };

  switch (pl) {
    case 'p': {
      const d = color === 'white' ? -1 : 1;
      if (col > 0) attacks.push([row + d, col - 1]);
      if (col < 7) attacks.push([row + d, col + 1]);
      break;
    }
    case 'n':
      [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]].forEach(([dr,dc]) => {
        const r=row+dr,c=col+dc;
        if(r>=0&&r<=7&&c>=0&&c<=7) attacks.push([r,c]);
      });
      break;
    case 'b': slide(-1,-1);slide(-1,1);slide(1,-1);slide(1,1); break;
    case 'r': slide(-1,0);slide(1,0);slide(0,-1);slide(0,1); break;
    case 'q': slide(-1,-1);slide(-1,1);slide(1,-1);slide(1,1);slide(-1,0);slide(1,0);slide(0,-1);slide(0,1); break;
    case 'k':
      [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]].forEach(([dr,dc]) => {
        const r=row+dr,c=col+dc;
        if(r>=0&&r<=7&&c>=0&&c<=7) attacks.push([r,c]);
      });
      break;
  }
  return attacks;
}

function isSquareAttacked(board, row, col, defenderColor) {
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (!p || pieceColor(p) === defenderColor) continue;
      if (getAttackSquares(board, r, c).some(([ar,ac]) => ar===row && ac===col)) return true;
    }
  }
  return false;
}

function isInCheck(board, color) {
  const king = color === 'white' ? 'K' : 'k';
  for (let r = 0; r < 8; r++)
    for (let c = 0; c < 8; c++)
      if (board[r][c] === king) return isSquareAttacked(board, r, c, color);
  return false;
}

function getRawMoves(board, row, col, gs) {
  const piece = board[row][col];
  if (!piece) return [];
  const color = pieceColor(piece);
  const pl = piece.toLowerCase();
  const moves = [];

  const addIfValid = (r, c) => {
    if (r<0||r>7||c<0||c>7) return false;
    const t = board[r][c];
    if (t) { if (pieceColor(t) !== color) moves.push([r,c]); return false; }
    moves.push([r,c]); return true;
  };

  const slide = (dr, dc) => {
    let r=row+dr,c=col+dc;
    while(r>=0&&r<=7&&c>=0&&c<=7) {
      const t=board[r][c];
      if(t) { if(pieceColor(t)!==color) moves.push([r,c]); break; }
      moves.push([r,c]); r+=dr; c+=dc;
    }
  };

  switch (pl) {
    case 'p': {
      const d = color==='white' ? -1 : 1;
      const sr = color==='white' ? 6 : 1;
      if (row+d>=0&&row+d<=7&&!board[row+d][col]) {
        moves.push([row+d,col]);
        if (row===sr&&!board[row+2*d][col]) moves.push([row+2*d,col]);
      }
      for (const dc of [-1,1]) {
        const r=row+d,c=col+dc;
        if(r>=0&&r<=7&&c>=0&&c<=7) {
          const t=board[r][c];
          if(t&&pieceColor(t)!==color) moves.push([r,c]);
          if(gs?.enPassantTarget) {
            const [er,ec]=gs.enPassantTarget;
            if(r===er&&c===ec) moves.push([r,c]);
          }
        }
      }
      break;
    }
    case 'n': [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]].forEach(([dr,dc])=>addIfValid(row+dr,col+dc)); break;
    case 'b': slide(-1,-1);slide(-1,1);slide(1,-1);slide(1,1); break;
    case 'r': slide(-1,0);slide(1,0);slide(0,-1);slide(0,1); break;
    case 'q': slide(-1,-1);slide(-1,1);slide(1,-1);slide(1,1);slide(-1,0);slide(1,0);slide(0,-1);slide(0,1); break;
    case 'k': {
      [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]].forEach(([dr,dc])=>addIfValid(row+dr,col+dc));
      if (gs?.castlingRights) {
        const rights = gs.castlingRights[color];
        const br = color==='white' ? 7 : 0;
        const rook = color==='white' ? 'R' : 'r';
        if (row===br&&col===4) {
          if (rights.kingSide&&!board[br][5]&&!board[br][6]&&board[br][7]===rook&&
              !isInCheck(board,color)&&!isSquareAttacked(board,br,5,color)&&!isSquareAttacked(board,br,6,color))
            moves.push([br,6]);
          if (rights.queenSide&&!board[br][3]&&!board[br][2]&&!board[br][1]&&board[br][0]===rook&&
              !isInCheck(board,color)&&!isSquareAttacked(board,br,3,color)&&!isSquareAttacked(board,br,2,color))
            moves.push([br,2]);
        }
      }
      break;
    }
  }
  return moves;
}

function getLegalMoves(board, row, col, gs) {
  const piece = board[row][col];
  if (!piece) return [];
  const color = pieceColor(piece);
  return getRawMoves(board, row, col, gs).filter(([tr,tc]) => {
    const nb = board.map(r=>[...r]);
    if (piece.toLowerCase()==='p' && gs?.enPassantTarget) {
      const [er,ec]=gs.enPassantTarget;
      if(tr===er&&tc===ec) nb[color==='white'?er+1:er-1][ec]=null;
    }
    nb[tr][tc]=piece; nb[row][col]=null;
    return !isInCheck(nb,color);
  });
}

function hasAnyLegalMoves(board, color, gs) {
  for (let r=0;r<8;r++) for (let c=0;c<8;c++) {
    const p=board[r][c];
    if(p&&pieceColor(p)===color&&getLegalMoves(board,r,c,gs).length>0) return true;
  }
  return false;
}

function updateCastlingRights(gs, piece, fr, fc, tr, tc) {
  const pl = piece.toLowerCase();
  const color = pieceColor(piece);
  if (pl==='k') { gs.castlingRights[color].kingSide=false; gs.castlingRights[color].queenSide=false; }
  else if (pl==='r') {
    if(color==='white'){if(fc===0)gs.castlingRights.white.queenSide=false;if(fc===7)gs.castlingRights.white.kingSide=false;}
    else {if(fc===0)gs.castlingRights.black.queenSide=false;if(fc===7)gs.castlingRights.black.kingSide=false;}
  }
  if(tr!==undefined){
    if(tr===7&&tc===0)gs.castlingRights.white.queenSide=false;
    if(tr===7&&tc===7)gs.castlingRights.white.kingSide=false;
    if(tr===0&&tc===0)gs.castlingRights.black.queenSide=false;
    if(tr===0&&tc===7)gs.castlingRights.black.kingSide=false;
  }
}

function toAlgebraic(col) { return 'abcdefgh'[col]; }

function getMoveNotation(from, to, piece, captured, promotion, check, checkmate) {
  const pl = piece.toLowerCase();
  const toSq = toAlgebraic(to[1]) + (8 - to[0]);
  const fromSq = toAlgebraic(from[1]) + (8 - from[0]);
  let n = '';
  if (pl !== 'p') n += piece.toUpperCase();
  else if (captured) n += toAlgebraic(from[1]);
  if (captured) n += 'x';
  n += toSq;
  if (promotion) n += '=' + promotion.toUpperCase();
  if (checkmate) n += '#'; else if (check) n += '+';
  return n || fromSq + '-' + toSq;
}

function validateAndApplyMove(game, from, to, color, promotion) {
  const board = game.board;
  const [fr,fc] = from;
  const [tr,tc] = to;
  const piece = board[fr][fc];

  if (!piece) return { valid: false, message: 'No piece at source.' };
  if (pieceColor(piece) !== color) return { valid: false, message: 'Not your piece.' };

  const legal = getLegalMoves(board, fr, fc, game);
  if (!legal.some(([r,c])=>r===tr&&c===tc)) return { valid: false, message: 'Illegal move.' };

  const nb = board.map(r=>[...r]);
  let captured = nb[tr][tc];
  let epCapture = null;
  const pl = piece.toLowerCase();

  // En passant
  if (pl==='p'&&game.enPassantTarget) {
    const [er,ec]=game.enPassantTarget;
    if(tr===er&&tc===ec) {
      const cr = color==='white'?er+1:er-1;
      epCapture = nb[cr][ec];
      nb[cr][ec]=null;
    }
  }

  // Castling rook move
  if (pl==='k'&&Math.abs(tc-fc)===2) {
    const br = color==='white'?7:0;
    if(tc===6){nb[br][5]=nb[br][7];nb[br][7]=null;}
    else {nb[br][3]=nb[br][0];nb[br][0]=null;}
  }

  nb[tr][tc]=piece;
  nb[fr][fc]=null;

  // En passant target update
  let newEP = null;
  if (pl==='p'&&Math.abs(tr-fr)===2) newEP=[(fr+tr)/2,fc];

  // Promotion
  let promotionPending = null;
  if (pl==='p'&&(tr===0||tr===7)) {
    if (promotion) {
      nb[tr][tc] = color==='white' ? promotion.toUpperCase() : promotion.toLowerCase();
    } else {
      game.board = nb;
      game.enPassantTarget = newEP;
      updateCastlingRights(game, piece, fr, fc, tr, tc);
      game.promotionPending = { row: tr, col: tc, color };
      return { valid: true, piece, captured: captured||epCapture, promotionPending: game.promotionPending };
    }
  }

  if (isInCheck(nb, color)) return { valid: false, message: 'Move leaves king in check.' };

  game.board = nb;
  game.enPassantTarget = newEP;
  updateCastlingRights(game, piece, fr, fc, tr, tc);

  const opp = color==='white'?'black':'white';
  const oppInCheck = isInCheck(nb, opp);
  const oppHasMoves = hasAnyLegalMoves(nb, opp, game);
  const checkmate = oppInCheck && !oppHasMoves;
  const stalemate = !oppInCheck && !oppHasMoves;

  return {
    valid: true, piece, captured: captured||epCapture,
    promotion: promotion||null, check: oppInCheck,
    checkmate, stalemate, draw: stalemate
  };
}

// ─── Routes ──────────────────────────────────────────────────────────────────

app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
app.get('/game/:roomId', (req, res) => res.sendFile(path.join(__dirname, 'public', 'game.html')));

app.post('/api/create-room', (req, res) => {
  let roomId;
  do { roomId = generateRoomId(); } while (rooms.has(roomId));
  rooms.set(roomId, createRoom(roomId));
  setTimeout(() => rooms.delete(roomId), 3 * 60 * 60 * 1000);
  res.json({ roomId, url: `/game/${roomId}` });
});

app.get('/api/room/:roomId', (req, res) => {
  const room = rooms.get(req.params.roomId.toUpperCase());
  if (!room) return res.status(404).json({ error: 'Room not found' });
  const activePlayers = room.players.filter(p => p.sessionId).length;
  res.json({ exists: true, playerCount: activePlayers, isFull: activePlayers >= 2, status: room.game.status });
});

// ─── Socket.IO ───────────────────────────────────────────────────────────────

io.on('connection', (socket) => {

  socket.on('join_game', ({ roomId, playerName, sessionId }) => {
    const rid = (roomId || '').toUpperCase();
    const room = rooms.get(rid);
    if (!room) { socket.emit('error_msg', { message: 'Game room not found. Please check the URL.' }); return; }

    const name = (playerName || '').trim().substring(0, 20) || `Player ${room.players.length + 1}`;

    // Reconnection
    const existing = room.players.find(p => p.sessionId === sessionId);
    if (existing) {
      existing.connected = true;
      existing.socketId = socket.id;
      socket.join(rid);
      if (room.disconnectTimers[existing.id]) {
        clearTimeout(room.disconnectTimers[existing.id]);
        delete room.disconnectTimers[existing.id];
      }
      socket.emit('game_joined', {
        playerId: existing.id, sessionId: existing.sessionId,
        color: existing.color, playerName: existing.name,
        game: room.game, players: sanitizePlayers(room.players)
      });
      socket.to(rid).emit('player_reconnected', { playerId: existing.id, playerName: existing.name });
      return;
    }

    // Full check
    const activePlayers = room.players.filter(p => p.sessionId);
    if (activePlayers.length >= 2) {
      socket.emit('game_full', { message: 'Game is full. Maximum 2 players allowed.' });
      return;
    }

    const newSessionId = uuidv4();
    const playerId = uuidv4();
    const color = room.players.length === 0
      ? (Math.random() < 0.5 ? 'white' : 'black')
      : (room.players[0].color === 'white' ? 'black' : 'white');

    const player = { id: playerId, sessionId: newSessionId, name, color, connected: true, socketId: socket.id };
    room.players.push(player);
    socket.join(rid);

    socket.emit('game_joined', {
      playerId, sessionId: newSessionId, color,
      playerName: name, game: room.game,
      players: sanitizePlayers(room.players)
    });

    socket.to(rid).emit('player_joined', {
      playerId, playerName: name, color,
      players: sanitizePlayers(room.players)
    });

    if (room.players.length === 2) {
      room.game.turn = Math.random() < 0.5 ? 'white' : 'black';
      room.game.status = 'playing';
      room.game.startTime = new Date();
      io.to(rid).emit('game_started', { turn: room.game.turn, players: sanitizePlayers(room.players) });
    }
  });

  socket.on('make_move', ({ roomId, sessionId, from, to, promotion }) => {
    const rid = (roomId || '').toUpperCase();
    const room = rooms.get(rid);
    if (!room) return;
    const player = room.players.find(p => p.sessionId === sessionId);
    if (!player) return;
    const game = room.game;

    if (game.turn !== player.color) { socket.emit('invalid_move', { message: "Not your turn." }); return; }
    if (game.status !== 'playing') { socket.emit('invalid_move', { message: 'Game is not in progress.' }); return; }

    const result = validateAndApplyMove(game, from, to, player.color, promotion);
    if (!result.valid) { socket.emit('invalid_move', { message: result.message || 'Invalid move.' }); return; }

    if (result.promotionPending) {
      io.to(rid).emit('promotion_needed', {
        row: result.promotionPending.row, col: result.promotionPending.col,
        color: result.promotionPending.color, board: game.board
      });
      return;
    }

    const notation = getMoveNotation(from, to, result.piece, result.captured, result.promotion, result.check, result.checkmate);
    const moveRecord = {
      number: game.moves.length + 1, playerId: player.id, playerName: player.name,
      from, to, notation, piece: result.piece, captured: result.captured,
      promotion: result.promotion, timestamp: new Date().toISOString()
    };
    game.moves.push(moveRecord);
    game.turn = game.turn === 'white' ? 'black' : 'white';
    game.inCheck = result.check ? game.turn : null;

    if (result.checkmate || result.stalemate || result.draw) {
      game.status = 'ended';
      if (result.checkmate) game.winner = player.color;
      else game.draw = true;
      game.endTime = new Date();
    }

    io.to(rid).emit('move_made', {
      move: moveRecord, board: game.board, turn: game.turn,
      status: game.status, winner: game.winner, draw: game.draw,
      check: result.check, checkmate: result.checkmate,
      enPassantTarget: game.enPassantTarget, castlingRights: game.castlingRights,
      inCheck: game.inCheck
    });

    if (game.status === 'ended') emitGameEnded(io, rid, room);
  });

  socket.on('promotion_choice', ({ roomId, sessionId, piece }) => {
    const rid = (roomId || '').toUpperCase();
    const room = rooms.get(rid);
    if (!room) return;
    const player = room.players.find(p => p.sessionId === sessionId);
    if (!player) return;
    const game = room.game;
    if (!game.promotionPending || game.promotionPending.color !== player.color) return;

    const { row, col } = game.promotionPending;
    const validPieces = ['q','r','b','n'];
    const chosen = validPieces.includes(piece.toLowerCase()) ? piece.toLowerCase() : 'q';
    const promoted = player.color === 'white' ? chosen.toUpperCase() : chosen;
    game.board[row][col] = promoted;
    game.promotionPending = null;

    const opp = player.color === 'white' ? 'black' : 'white';
    const oppInCheck = isInCheck(game.board, opp);
    const oppHasMoves = hasAnyLegalMoves(game.board, opp, game);

    // Add move record for the pawn move that triggered promotion
    const lastMove = game.moves[game.moves.length - 1];
    if (lastMove) {
      lastMove.promotion = chosen.toUpperCase();
      lastMove.notation += '=' + chosen.toUpperCase();
      if (!oppHasMoves && oppInCheck) lastMove.notation += '#';
      else if (oppInCheck) lastMove.notation += '+';
    }

    game.inCheck = oppInCheck ? opp : null;

    if (!oppHasMoves) {
      game.status = 'ended';
      if (oppInCheck) game.winner = player.color; else game.draw = true;
      game.endTime = new Date();
    }

    io.to(rid).emit('promotion_complete', {
      board: game.board, row, col, piece: promoted,
      status: game.status, winner: game.winner, draw: game.draw,
      check: oppInCheck, inCheck: game.inCheck,
      moves: game.moves
    });

    if (game.status === 'ended') emitGameEnded(io, rid, room);
  });

  socket.on('play_again', ({ roomId, sessionId }) => {
    const rid = (roomId || '').toUpperCase();
    const room = rooms.get(rid);
    if (!room) return;
    const player = room.players.find(p => p.sessionId === sessionId);
    if (!player) return;

    if (!room.game.playAgainVotes.includes(player.id)) room.game.playAgainVotes.push(player.id);
    socket.to(rid).emit('play_again_vote', { playerName: player.name, votes: room.game.playAgainVotes.length });

    if (room.game.playAgainVotes.length >= 2) {
      room.players.forEach(p => { p.color = p.color === 'white' ? 'black' : 'white'; });
      const newGame = createGameState();
      newGame.status = 'playing';
      newGame.startTime = new Date();
      newGame.turn = Math.random() < 0.5 ? 'white' : 'black';
      room.game = newGame;
      io.to(rid).emit('game_reset', {
        game: room.game, players: sanitizePlayers(room.players), turn: room.game.turn
      });
    }
  });

  socket.on('offer_draw', ({ roomId, sessionId }) => {
    const rid = (roomId || '').toUpperCase();
    const room = rooms.get(rid);
    if (!room) return;
    const player = room.players.find(p => p.sessionId === sessionId);
    if (!player) return;
    socket.to(rid).emit('draw_offered', { playerName: player.name });
  });

  socket.on('respond_draw', ({ roomId, sessionId, accept }) => {
    const rid = (roomId || '').toUpperCase();
    const room = rooms.get(rid);
    if (!room) return;
    if (accept) {
      room.game.status = 'ended';
      room.game.draw = true;
      room.game.endTime = new Date();
      emitGameEnded(io, rid, room);
    } else {
      const player = room.players.find(p => p.sessionId === sessionId);
      socket.to(rid).emit('draw_declined', { playerName: player?.name });
    }
  });

  socket.on('resign', ({ roomId, sessionId }) => {
    const rid = (roomId || '').toUpperCase();
    const room = rooms.get(rid);
    if (!room) return;
    const player = room.players.find(p => p.sessionId === sessionId);
    if (!player) return;
    const opp = player.color === 'white' ? 'black' : 'white';
    room.game.status = 'ended';
    room.game.winner = opp;
    room.game.endTime = new Date();
    emitGameEnded(io, rid, room, player.name);
  });

  socket.on('disconnect', () => {
    for (const [rid, room] of rooms) {
      const player = room.players.find(p => p.socketId === socket.id);
      if (!player) continue;
      player.connected = false;
      socket.to(rid).emit('player_disconnected', { playerId: player.id, playerName: player.name });
      room.disconnectTimers[player.id] = setTimeout(() => {
        if (!player.connected && room.game.status === 'playing') {
          const opp = player.color === 'white' ? 'black' : 'white';
          room.game.status = 'ended';
          room.game.winner = opp;
          room.game.endTime = new Date();
          emitGameEnded(io, rid, room, null, player.name);
        }
        delete room.disconnectTimers[player.id];
      }, 60000);
      break;
    }
  });
});

function sanitizePlayers(players) {
  return players.map(p => ({ id: p.id, name: p.name, color: p.color, connected: p.connected }));
}

function emitGameEnded(io, rid, room, resignedPlayer, disconnectedPlayer) {
  const g = room.game;
  const duration = g.endTime && g.startTime ? Math.floor((g.endTime - g.startTime) / 1000) : 0;
  const winnerName = g.winner ? room.players.find(p => p.color === g.winner)?.name : null;
  io.to(rid).emit('game_ended', {
    winner: g.winner, draw: g.draw, winnerName,
    totalMoves: g.moves.length, duration,
    resignedPlayer: resignedPlayer || null,
    disconnectedPlayer: disconnectedPlayer || null
  });
}

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Chess server: http://localhost:${PORT}`));

// Client-side chess engine — mirrors server logic for legal move highlighting
const ChessEngine = (() => {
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
      let r = row+dr, c = col+dc;
      while(r>=0&&r<=7&&c>=0&&c<=7) {
        attacks.push([r,c]);
        if(board[r][c]) break;
        r+=dr; c+=dc;
      }
    };

    switch(pl) {
      case 'p': {
        const d = color==='white'?-1:1;
        if(col>0) attacks.push([row+d,col-1]);
        if(col<7) attacks.push([row+d,col+1]);
        break;
      }
      case 'n':
        [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]].forEach(([dr,dc])=>{
          const r=row+dr,c=col+dc;
          if(r>=0&&r<=7&&c>=0&&c<=7) attacks.push([r,c]);
        });
        break;
      case 'b': slide(-1,-1);slide(-1,1);slide(1,-1);slide(1,1); break;
      case 'r': slide(-1,0);slide(1,0);slide(0,-1);slide(0,1); break;
      case 'q': slide(-1,-1);slide(-1,1);slide(1,-1);slide(1,1);slide(-1,0);slide(1,0);slide(0,-1);slide(0,1); break;
      case 'k':
        [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]].forEach(([dr,dc])=>{
          const r=row+dr,c=col+dc;
          if(r>=0&&r<=7&&c>=0&&c<=7) attacks.push([r,c]);
        });
        break;
    }
    return attacks;
  }

  function isSquareAttacked(board, row, col, defenderColor) {
    for(let r=0;r<8;r++) for(let c=0;c<8;c++) {
      const p=board[r][c];
      if(!p||pieceColor(p)===defenderColor) continue;
      if(getAttackSquares(board,r,c).some(([ar,ac])=>ar===row&&ac===col)) return true;
    }
    return false;
  }

  function isInCheck(board, color) {
    const king = color==='white'?'K':'k';
    for(let r=0;r<8;r++) for(let c=0;c<8;c++)
      if(board[r][c]===king) return isSquareAttacked(board,r,c,color);
    return false;
  }

  function getRawMoves(board, row, col, gs) {
    const piece = board[row][col];
    if(!piece) return [];
    const color = pieceColor(piece);
    const pl = piece.toLowerCase();
    const moves = [];

    const addIfValid = (r,c) => {
      if(r<0||r>7||c<0||c>7) return false;
      const t=board[r][c];
      if(t){if(pieceColor(t)!==color)moves.push([r,c]);return false;}
      moves.push([r,c]);return true;
    };
    const slide = (dr,dc) => {
      let r=row+dr,c=col+dc;
      while(r>=0&&r<=7&&c>=0&&c<=7){
        const t=board[r][c];
        if(t){if(pieceColor(t)!==color)moves.push([r,c]);break;}
        moves.push([r,c]);r+=dr;c+=dc;
      }
    };

    switch(pl) {
      case 'p': {
        const d=color==='white'?-1:1;
        const sr=color==='white'?6:1;
        if(row+d>=0&&row+d<=7&&!board[row+d][col]){
          moves.push([row+d,col]);
          if(row===sr&&!board[row+2*d][col]) moves.push([row+2*d,col]);
        }
        for(const dc of [-1,1]){
          const r=row+d,c=col+dc;
          if(r>=0&&r<=7&&c>=0&&c<=7){
            const t=board[r][c];
            if(t&&pieceColor(t)!==color) moves.push([r,c]);
            if(gs?.enPassantTarget){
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
        if(gs?.castlingRights){
          const rights=gs.castlingRights[color];
          const br=color==='white'?7:0;
          const rook=color==='white'?'R':'r';
          if(row===br&&col===4){
            if(rights.kingSide&&!board[br][5]&&!board[br][6]&&board[br][7]===rook&&
               !isInCheck(board,color)&&!isSquareAttacked(board,br,5,color)&&!isSquareAttacked(board,br,6,color))
              moves.push([br,6]);
            if(rights.queenSide&&!board[br][3]&&!board[br][2]&&!board[br][1]&&board[br][0]===rook&&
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
    if(!piece) return [];
    const color = pieceColor(piece);
    return getRawMoves(board,row,col,gs).filter(([tr,tc])=>{
      const nb=board.map(r=>[...r]);
      if(piece.toLowerCase()==='p'&&gs?.enPassantTarget){
        const [er,ec]=gs.enPassantTarget;
        if(tr===er&&tc===ec) nb[color==='white'?er+1:er-1][ec]=null;
      }
      nb[tr][tc]=piece;nb[row][col]=null;
      return !isInCheck(nb,color);
    });
  }

  return { getLegalMoves, isInCheck, pieceColor };
})();

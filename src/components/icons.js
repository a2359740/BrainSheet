export const icons={
arrow:'M6 18 18 6M7 6h11v11',
user:'M20 21a8 8 0 0 0-16 0M12 13a5 5 0 1 0 0-10 5 5 0 0 0 0 10',
list:'M4 6h1m4 0h11M4 12h1m4 0h11M4 18h1m4 0h11',
back:'M10 5l-7 7 7 7M3 12h18',
matrix:'M7 3H3v18h4M17 3h4v18h-4M9 8h.1m6 0h.1M9 12h.1m6 0h.1M9 16h.1m6 0h.1',
correct:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M7 12l3 3 7-7',
incorrect:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9 9l6 6m0-6-6 6',
full:'M8 3H3v5m13-5h5v5M3 16v5h5m8 0h5v-5',
grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
chart:'M4 20V10m5 10V4m6 16v-7m5 7V7',
change:'M20 10A8 8 0 0 0 6 6L3 9m0-5v5h5M4 14a8 8 0 0 0 14 4l3-3m0 5v-5h-5',
layers:'m12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5',
close:'M5 5l14 14M19 5 5 19',
trash:'M4 7h16M9 7V4h6v3m-8 0 1 13h8l1-13M10 11v6m4-6v6',
save:'M6 4q0-1 1-1h10q1 0 1 1v17l-6-4-6 4z',
ai:'M10 4q1 9 8 9-7 0-8 9-1-9-8-9 7 0 8-9zM19 2v6m-3-3h6',
shuffle:'M3 6h2c6 0 7 12 13 12h3m-3-3 3 3-3 3M3 18h2q2.7 0 5-4m4-6q2-2 4-2h3m-3-3 3 3-3 3',
logic:'M9 19h6m-5 3h4M8 16c0-3-3-3-3-8a7 7 0 0 1 14 0c0 5-3 5-3 8z',
set:'M15 12a7 7 0 1 1-14 0 7 7 0 1 1 14 0m8 0a7 7 0 1 1-14 0 7 7 0 1 1 14 0',
rel:'M9 15l6-6m-5-2 2-2a5 5 0 0 1 7 7l-2 2m-3 3-2 2a5 5 0 0 1-7-7l2-2',
graph:'M12 3a3 3 0 1 0 .1 0M5 15a3 3 0 1 0 .1 0m14 0a3 3 0 1 0 .1 0M10 9l-4 6m8-6 4 6M8 18h8'
}
export const icon=(id,w=18,fill=false)=>'<svg width="'+w+'" height="'+w+'" viewBox="0 0 24 24" fill="'+(fill?'currentColor':'none')+'" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="'+icons[id]+'"/></svg>'

export const palette = {
  '01': { color:'#c0a3ff', icon:'logic' },
  '02': { color:'#deafff', icon:'logic' },
  '03': { color:'#62bbff', icon:'set' },
  '04': { color:'#ffb463', icon:'graph' },
  '05': { color:'#ffc98b', icon:'graph' },
  '06': { color:'#46e2c3', icon:'rel' },
  '07': { color:'#82d4ff', icon:'matrix' },
  '08': { color:'#9faeff', icon:'logic' },
  '09': { color:'#78e6b6', icon:'set' },
  '10': { color:'#ffadac', icon:'graph' },
  logic: { color: '#c0a3ff', icon: 'logic' },
  sets: { color: '#62bbff', icon: 'set' },
  relations: { color: '#46e2c3', icon: 'rel' },
  graphs: { color: '#ffb463', icon: 'graph' }
}

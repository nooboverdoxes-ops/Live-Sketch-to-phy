// Runs inside a browser. All paths are original synthetic test fixtures on a 320 x 380 page.
module.exports = function sketchSamples() {
  const samples = [];
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 380;
  const c = canvas.getContext('2d');
  const blue = '#3451ac', pink = '#cd3a66', dark = '#373547', green = '#237f61';
  function page(shade = false) {
    const light = c.createLinearGradient(0, 20, 315, 360);
    light.addColorStop(0, '#acb1b8');
    light.addColorStop(1, '#f8f5ed');
    c.fillStyle = shade ? light : '#fff';
    c.fillRect(0, 0, 320, 380);
    c.lineCap = c.lineJoin = 'round';
  }
  function line(d, colour = blue, weight = 5, fill = null) {
    const path = new Path2D(d);
    if (fill) { c.fillStyle = fill; c.fill(path); }
    c.lineWidth = weight; c.strokeStyle = colour; c.stroke(path);
  }
  function disk(x,y,r,colour,fill,weight = 5) {
    c.beginPath(); c.arc(x,y,r,0,Math.PI*2);
    if (fill) { c.fillStyle = fill; c.fill(); }
    c.strokeStyle = colour; c.lineWidth = weight; c.stroke();
  }
  function face(x,y,r,colour = blue,fill = null,weight = 5) {
    disk(x,y,r,colour,fill,weight);
    for (const s of [-1,1]) disk(x+s*r*.35,y-r*.12,r*.055,colour,colour,weight);
    line('M'+(x-r*.32)+' '+(y+r*.26)+' q'+r*.32+' '+r*.28+' '+r*.64+' 0',colour,weight);
  }
  function save(id,title) {
    samples.push({id,title,src:canvas.toDataURL('image/jpeg',0.87)});
  }
  function eye(x,y){disk(x,y,4,dark,dark,2)}
  const gold='#f5ad51',mint='#79d1b6',sky='#80c8f5',rose='#f59aab';
  page(true);
  line('M216 169Q283 174 278 110',dark,12);
  for(const x of [102,136,193,229])line('M'+x+' 212v70h-11',dark,15);
  line('M84 157Q245 123 247 185Q257 254 94 224Z',dark,5,gold);
  line('M35 137L40 64L82 102L121 67L132 143',dark,5,gold);
  face(83,145,54,dark,gold);line('M50 150L14 141M50 158L14 167M111 150L151 140M111 158L151 167',dark,3);
  save('cat','แมวสี่ขาหางยาว');
  page();line('M232 181Q264 185 285 150',blue,11);
  line('M92 160L235 165L242 280H213V226H129V279H100Z',blue,6);
  face(87,135,53);line('M48 100Q5 101 31 186L51 153Z M121 96Q177 98 145 182L120 145Z',blue,5,sky);
  disk(88,143,7,dark,dark);
  save('dog','หมาหูตก');
  page();line('M122 120Q52 1 116 28L151 118M169 115Q185 1 221 27Q234 63 195 124',pink,5,rose);
  line('M125 197L80 248 M198 196L244 245 M137 282L111 335 M182 283L207 335',pink,22);
  disk(160,241,60,pink,'#ffe4ea');face(160,152,66,pink,'#fff7ee');
  save('rabbit','กระต่ายยืนสองขา');
  page(true);line('M151 204L28 111Q7 227 129 232M175 203L293 103Q302 229 188 235',blue,5,sky);
  line('M143 245L129 305L108 305M174 244L192 305L212 305',dark,7);disk(160,211,55,blue,sky);disk(160,134,46,blue,sky);eye(145,128);eye(179,128);line('M145 145H179L160 162Z',dark,3,gold);
  save('bird','นกกางปีก');
  page(); line('M231 183L296 125L288 255L228 212 M241 192Q153 59 34 188Q141 320 241 192Z',blue,5,sky);
  eye(87,177);line('M138 155Q167 188 134 219',blue);
  save('fish','ปลาหางสามเหลี่ยม');
  page();for(let x=72;x<=247;x+=25)line('M'+x+' 202q-25 87 12 91q12 4 4 -20',pink,12);
  face(160,153,94,pink,rose);
  save('octopus','หมึกแปดหนวด');
  page(true);line('M162 156Q-12 2 42 184L100 211Q-8 323 110 306L158 238Q232 357 273 280L224 209Q327 157 272 90Q229 62 162 156Z',pink,6,rose);
  line('M157 140L128 68M161 140L195 71M159 131L159 249',dark,10);
  for(const x of [87,232])disk(x,148,19,pink,gold);
  save('butterfly','ผีเสื้อ');
  page();line('M43 135C275 35 257 198 148 183S24 291 270 266',green,30);
  disk(54,135,33,green,mint);eye(45,122);line('M25 144L12 157',pink,4);
  save('snake','งูขด');
  page();disk(248,198,39,green,mint);eye(263,192);
  line('M97 215L78 272M195 216L217 272M66 211L25 193',green,18);
  line('M42 221Q117 15 239 220Z',green,6,mint);line('M88 214L121 143L177 151L195 218',green,4);
  save('turtle','เต่า');
  page(true);line('M41 170L83 128L234 150L264 266H217L197 222L136 216L126 269H84L89 190Z',blue,5,sky);
  disk(124,140,58,blue,sky);disk(166,146,39,blue,sky);eye(99,136);
  line('M82 159Q71 289 28 235',blue,23);line('M235 152L279 212',dark,5);
  save('elephant','ช้างงวงยาว');
  return samples;
};

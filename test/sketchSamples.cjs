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
  page(true); face(156,78,45);
  line('M156 124 L159 241 L103 333 M159 241 L216 329 M61 202 L156 150 L249 198');
  save('stick','คนก้างปลา');
  page(); face(160,72,41,dark,'#ffbc72');
  line('M140 116L58 139L43 122 M180 116L261 138L280 116',pink,23);
  line('M142 216L111 315L86 315 M178 216L210 315L235 315',blue,29);
  line('M126 113L193 113L201 227L120 228Z',dark,5,'#ff7256');
  save('kid','คนกางแขน');
  page(true); face(155,121,97,pink);
  line('M136 216L96 266L136 234 M175 218L211 260L178 233 M132 218L124 284L190 284L178 218 M144 285L140 327L123 326 M173 285L180 330L197 329',pink,5);
  save('bighead','หัวโตแขนสั้น');
  page(); face(159,75,46,green,'#ffda94');
  line('M134 119L112 207L127 248L136 158 M183 119L205 209L194 245L180 156',green,13);
  line('M135 119L181 119L189 245L129 245Z',green,4,'#86dabc');
  line('M146 246L144 336L125 335 M169 246L170 340L188 337',dark,19);
  save('close','แขนแนบลำตัว');
  // Fists lower than the waist, a slim slanted gap, and a shadow at the page edge.
  page(true); face(144,72,51,dark,null,3);
  line('M0 0L17 117H0Z',dark,2,dark);
  line('M140 124V137 M158 121V137 M102 137H202L225 169L236 250H220L208 176L193 158L207 233L221 332H236V348H188L175 241H154L167 356H107V340H124L111 233L105 160L88 184L92 260H74L69 177Z',dark,3);
  disk(83,261,13,dark,'white',3); disk(228,250,13,dark,'white',3);
  save('standing','ยืนเอียง มืออยู่ต่ำกว่าเอว');
  page(true); face(165,79,51,pink,null,3);
  line('M137 125L120 222L198 225L188 126L140 125 M134 139L50 204L66 218L130 168 M192 139L260 204L246 218L194 167 M123 223L88 318L113 327L154 228 M171 225L206 325L231 317L198 226',pink,3);
  save('gaps','ปากกาสี เส้นไม่ปิด');
  page(); face(143,84,55,'#c6c6c6',null,2);
  line('M143 139L160 250L102 331 M160 250L210 334 M70 180L151 162L254 185','#c6c6c6',2);
  save('pencil','ดินสอจาง');
  page(); line('M81 125L84 47L141 88L195 85L245 40L239 135',dark,5,'#ffb053');
  face(160,156,94,dark,'#ffb053');
  line('M100 172L35 161 M101 183L34 197 M218 172L293 157 M219 184L295 194 M149 164L172 163L161 174Z',dark,4);
  save('cat','หน้าแมว');
  page(true); line('M231 183L296 125L288 255L228 212 M241 192Q153 59 34 188Q141 320 241 192Z',blue,5,'#72d6da');
  disk(87,177,8,dark,dark);line('M138 155Q167 188 134 219',blue);
  save('fish','ปลา');
  page(); line('M151 61Q217 105 203 246L115 244Q102 140 151 61Z',blue,6,'#9dd8f8');
  line('M151 61L190 119L121 118Z M114 188L61 267L114 239Z M202 184L254 264L203 238Z',pink,5,'#ff8177');
  disk(157,165,24,blue,'#fff');line('M134 246L153 328L186 248Z','#ff9812',6,'#ffe562');
  save('rocket','จรวด');
  page(); line('M156 305Q25 205 35 124Q46 44 156 117Q244 40 278 124Q298 187 156 305Z',pink,7,'#ff96aa');
  save('heart','หัวใจ');
  page(true); line('M165 38L194 146L299 145L216 211L241 315L155 248L66 311L105 205L24 139L130 145Z','#915204',5,'#ffdc53');
  save('star','ดาว');
  page(); line('M65 169L65 306L258 306L255 167Z',dark,5,'#ffcc73');line('M30 169L153 51L287 167Z',dark,5,'#e96752');line('M131 306L131 221L183 221L183 305',dark);
  save('house','บ้าน');
  page(); face(82,115,37,blue);face(241,115,37,pink);
  for(const x of [82,241]) line('M'+x+' 153v83l-38 65m38 -65l38 65M'+(x-54)+' 204l54 -29 54 29',x===82?blue:pink,7);
  save('pair','สองคนในแผ่นเดียว');
  page(true); line('M35 123Q301 311 269 69L70 288Q272 329 88 96L219 263Q125 337 54 101',green,6);
  save('scribble','เส้นขยุกขยิก');
  page(); disk(161,183,4,blue,blue,2);save('dot','จุดเดียว');
  page();save('blank','กระดาษเปล่า');
  return samples;
};

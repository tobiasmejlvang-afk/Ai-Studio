const scenes = [
  {id:"kyst", name:"Kyst med dis og vand", mode:"extend", crop:[281,89,82,92]},
  {id:"bord", name:"Træbord med porcelæn", mode:"extend", crop:[281,111,82,92]},
  {id:"glas", name:"Frostet glas på mat væg", mode:"replace", crop:[105,77,114,113]},
  {id:"keramik", name:"Keramik på blåt stof", mode:"replace", crop:[105,77,114,113]},
];

async function fixture(page, id) {
  const png = await page.evaluate(id => {
    const surface = (w,h) => {
      const canvas=document.createElement("canvas");
      canvas.width=w;canvas.height=h;
      return canvas;
    };
    const canvas=surface(320,240), ctx=canvas.getContext("2d");
    const fill=(context,colors,x0,y0,x1,y1,x,y,w,h)=>{
      const gradient=context.createLinearGradient(x0,y0,x1,y1);
      colors.forEach(([stop,color])=>gradient.addColorStop(stop,color));
      context.fillStyle=gradient;
      context.fillRect(x,y,w,h);
    };
    const oval=(context,x,y,rx,ry,color,rotation=0)=>{
      context.beginPath();context.ellipse(x,y,rx,ry,rotation,0,Math.PI*2);context.fillStyle=color;context.fill();
    };
    const path=(context,steps,color,stroke)=>{
      context.beginPath();
      for (const [command,...args] of steps) context[command](...args);
      if(color){context.fillStyle=color;context.fill();}
      if(stroke){context.strokeStyle=stroke;context.stroke();}
    };
    let seed=8707349;
    const noise=()=>{
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      return seed/4294967296;
    };
    const sky=()=>{
      fill(ctx,[[0,"#546e88"],[.58,"#93a2ab"],[1,"#e3b889"]],0,0,24,142,0,0,320,142);
      for (let i=0;i<43;i++) {
        const x=noise()*395-34,y=46+noise()*87;
        oval(ctx,x,y,13+noise()*55,1+noise()*4,i%4===0?"#fbe1b91f":"#d6dbdd10",noise()*.027);
      }
      fill(ctx,[[0,"#677c88"],[1,"#2c5361"]],0,135,0,240,0,135,320,105);
      path(ctx,[["moveTo",0,135.3],["lineTo",320,134.5]],null,"#54717b70");
      for(let i=0;i<150;i++){
        const x=noise()*330-4,y=139+noise()*101,width=4+noise()*24;
        path(ctx,[["moveTo",x,y],["quadraticCurveTo",x+width/2,y-.8,x+width,y+.3]],null,i%4===0?"#c5dadb46":"#abc9ce20");
      }
      path(ctx,[["moveTo",0,137],["lineTo",22,115],["lineTo",58,105],["lineTo",83,122],["lineTo",124,136],["lineTo",183,149],["lineTo",68,153],["lineTo",0,166],["closePath"]],"#344b51");
      path(ctx,[["moveTo",0,155],["lineTo",50,142],["lineTo",76,151],["lineTo",155,157],["lineTo",94,171],["lineTo",22,185],["lineTo",0,186],["closePath"]],"#495c5b");
    };
    const tabletop=()=>{
      fill(ctx,[[0,"#ddc9aa"],[.57,"#b7a88f"],[1,"#8d8272"]],34,0,312,134,0,0,320,132);
      fill(ctx,[[0,"#b0845e"],[.63,"#9f6b49"],[1,"#764d3d"]],0,133,64,240,0,132,320,108);
      path(ctx,[["moveTo",0,131.5],["lineTo",320,131.5]],null,"#6e563978");
      for(let i=0;i<76;i++){
        const y=135+noise()*105,offset=noise()*3;
        path(ctx,[["moveTo",-6,y],["bezierCurveTo",82,y+offset,214,y-offset,326,y+offset/2]],null,i%5===0?"#44280f38":"#f2cfa023");
      }
      oval(ctx,107,169,74,16,"#37282039",.05);
      oval(ctx,102,156,56,17,"#9d9680");
      oval(ctx,101,153,49,12,"#e5daca");
      const glaze=ctx.createLinearGradient(64,84,133,153);
      glaze.addColorStop(0,"#f4eee2");glaze.addColorStop(.8,"#c9bfab");glaze.addColorStop(1,"#8f8577");
      path(ctx,[["moveTo",68,88],["lineTo",74,133],["quadraticCurveTo",76,148,104,149],["quadraticCurveTo",127,148,132,134],["lineTo",138,88],["closePath"]],glaze);
      oval(ctx,103,87,35,10,"#f5ecde");
      oval(ctx,103,88,28,6,"#7f6553");
      ctx.lineWidth=7;
      path(ctx,[["moveTo",132,100],["quadraticCurveTo",166,87,159,113],["quadraticCurveTo",154,128,134,129]],null,"#d1c5af");
      ctx.lineWidth=1;
    };
    const wall=warm=>{
      fill(ctx,warm ? [[0,"#e0c3a9"],[.59,"#b68e78"],[1,"#816964"]] : [[0,"#839ba9"],[.59,"#647989"],[1,"#374c62"]],
        0,38,320,171,0,0,320,182);
      fill(ctx,warm ? [[0,"#927159"],[1,"#705243"]] : [[0,"#556e80"],[1,"#344b5d"]],
        0,175,0,240,0,176,320,64);
      for(let i=0;i<130;i++){
        const x=noise()*320,y=176+noise()*64,width=4+noise()*35;
        path(ctx,[["moveTo",x,y],["lineTo",x+width,y+(x-155)*.009]],null,warm?"#dfc6ad20":"#cfe8e625");
      }
      for(let i=0;i<540;i++){
        const x=noise()*320,y=noise()*233;
        ctx.fillStyle=i%2===0?"#ffffff1b":"#1d202415";
        ctx.fillRect(x,y,1,1);
      }
      oval(ctx,178,180,51,9,warm?"#311d234e":"#19213364",.04);
      if(warm){
        const glass=ctx.createRadialGradient(156,113,5,170,135,36);
        glass.addColorStop(0,"#e89b7c");glass.addColorStop(.52,"#ae5645");glass.addColorStop(1,"#6d403c");
        oval(ctx,170,136,35,38,glass);
      }else{
        const blue=ctx.createLinearGradient(138,105,207,167);
        blue.addColorStop(0,"#aac6dc");blue.addColorStop(.46,"#4f81a8");blue.addColorStop(1,"#284f76");
        path(ctx,[["moveTo",143,106],["quadraticCurveTo",169,93,196,108],["lineTo",201,159],["quadraticCurveTo",198,175,171,176],
          ["quadraticCurveTo",142,172,140,159],["closePath"]],blue);
        oval(ctx,169,108,27,7,"#7a9eba");
        oval(ctx,169,108,23,4,"#254f72");
      }
    };
    const reference=surface(120,134), ref=reference.getContext("2d");
    const frosted=()=>{
      const vase=ref.createLinearGradient(26,0,94,0);
      vase.addColorStop(0,"#8cb3b4c9");vase.addColorStop(.34,"#c5eeedbf");vase.addColorStop(.5,"#def0e9b9");vase.addColorStop(1,"#6c9eacda");
      path(ref,[["moveTo",45,14],["lineTo",73,14],["lineTo",74,40],["bezierCurveTo",87,50,91,65,90,90],["lineTo",86,111],
        ["quadraticCurveTo",82,119,60,120],["quadraticCurveTo",33,119,32,110],["lineTo",28,91],["bezierCurveTo",27,64,36,49,45,40],["closePath"]],vase);
      oval(ref,59,15,14,4,"#d0eceadd");
      oval(ref,59,15,11,2,"#7b9fa98f");
      for(let x=34;x<87;x+=4){
        const length=19-Math.abs(x-59)*.72;
        path(ref,[["moveTo",x,70-length],["quadraticCurveTo",x-2,89,x+2,112-length/5]],null,x%3===0?"#ffffff85":"#b6dce25d");
      }
      oval(ref,58,114,20,3,"#a9ced1a9");
    };
    const ceramic=()=>{
      const glaze=ref.createRadialGradient(42,45,3,61,73,55);
      glaze.addColorStop(0,"#f5b789");glaze.addColorStop(.57,"#ba6945");glaze.addColorStop(1,"#784633");
      ref.lineWidth=8;
      path(ref,[["moveTo",84,50],["quadraticCurveTo",114,40,107,69],["quadraticCurveTo",104,90,88,92]],null,"#9f553c");
      ref.lineWidth=1;
      path(ref,[["moveTo",35,29],["lineTo",78,29],["lineTo",76,41],["bezierCurveTo",99,57,99,88,89,105],
        ["quadraticCurveTo",85,115,58,117],["quadraticCurveTo",33,116,29,101],["bezierCurveTo",20,74,20,60,37,43],["closePath"]],glaze);
      oval(ref,56.5,29,21.5,5,"#dc9470");
      oval(ref,56.5,29,16,2.4,"#663b30");
      for(let y=53;y<108;y+=4) {
        const bow=8+Math.sin((y-53)/55*Math.PI)*13;
        path(ref,[["moveTo",44-bow,y],["quadraticCurveTo",59,y+4,72+bow,y]],null,y%3===0?"#f7b98475":"#6c3e3845");
      }
    };
    if(id==="kyst") sky();
    if(id==="bord") tabletop();
    if(id==="glas") {wall(true);frosted();}
    if(id==="keramik") {wall(false);ceramic();}
    return {image:canvas.toDataURL("image/png").split(",")[1],reference:reference.toDataURL("image/png").split(",")[1]};
  },id);
  return {image:Buffer.from(png.image,"base64"),reference:Buffer.from(png.reference,"base64")};
}

module.exports = {scenes,fixture};

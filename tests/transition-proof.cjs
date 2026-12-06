async function comparison(page, mode, crop, profiles) {
  return page.evaluate(async ({mode,crop,profiles})=>{
    async function decode(data) {
      const bitmap=await createImageBitmap(await(await fetch(`data:image/png;base64,${data}`)).blob());
      const {width,height}=bitmap;
      const canvas=new OffscreenCanvas(width,height);
      const ctx=canvas.getContext("2d",{willReadFrequently:true});
      ctx.drawImage(bitmap,0,0);bitmap.close();
      return {width,height,pixels:ctx.getImageData(0,0,width,height).data};
    }
    const [left,right]=await Promise.all(profiles.map(profile=>Promise.all([profile.image,profile.mask,profile.result].map(decode))));
    if(left[0].width!==right[0].width || left[0].height!==right[0].height) throw Error("Forskellige arbejdsmål");
    const [x0,y0,w,h]=crop;
    const measurements=[];
    for (const [image,mask,result] of [left,right]) {
      const {width,height}=image;
      if(mask.width!==width||mask.height!==height||result.width!==width||result.height!==height) throw Error("Masken og resultat har forskellige mål");
      const selected=i=>mask.pixels[i]>0 && mask.pixels[i+3]>0;
      let changedProtected=0, protectedPixels=0, changedSelected=0, selectedPixels=0, opaqueSelected=0;
      const steps=[], cropSteps=[];
      for (let y=0;y<height;y++) for(let x=0;x<width;x++) {
        const i=(y*width+x)*4;
        const inside=selected(i);
        const changed=image.pixels[i]!==result.pixels[i] || image.pixels[i+1]!==result.pixels[i+1] ||
          image.pixels[i+2]!==result.pixels[i+2] || image.pixels[i+3]!==result.pixels[i+3];
        if(inside) {
          selectedPixels++;
          if(changed) changedSelected++;
          if(result.pixels[i+3]===255) opaqueSelected++;
        } else {
          protectedPixels++;
          if(changed) changedProtected++;
        }
        const right=x+1<width && selected(i+4)!==inside;
        const below=mode==="replace" && y+1<height && selected(i+width*4)!==inside;
        for (const delta of [right?4:0,below?width*4:0]) {
          if(!delta) continue;
          const jump=(Math.abs(result.pixels[i]-result.pixels[i+delta])+Math.abs(result.pixels[i+1]-result.pixels[i+delta+1])+
            Math.abs(result.pixels[i+2]-result.pixels[i+delta+2]))/3;
          steps.push(jump);
          if(x>=x0 && x<x0+w && y>=y0 && y<y0+h) cropSteps.push(jump);
        }
      }
      function describe(values) {
        values.sort((a,b)=>a-b);
        const mean=values.reduce((sum,n)=>sum+n,0)/values.length;
        return {samples:values.length,mean:Math.round(mean*100)/100,p90:Math.round(values[Math.floor((values.length-1)*.9)]*100)/100};
      }
      measurements.push({size:[width,height],changedProtected,protectedPixels,changedSelected,selectedPixels,opaqueSelected,
        edge:describe(steps),cropEdge:describe(cropSteps)});
    }
    return measurements;
  },{mode,crop,profiles});
}

async function contactSheet(page, rows, label) {
  const png=await page.evaluate(async ({rows,label})=>{
    const gutter=26, width=1138, rowHeight=504;
    const sheet=new OffscreenCanvas(width,98+rows.length*rowHeight), ctx=sheet.getContext("2d");
    const dark="#15191b", panel="#252b2d", text="#eee8dd", subtle="#c6c2b9", accent="#efaa6e";
    ctx.fillStyle=dark;ctx.fillRect(0,0,sheet.width,sheet.height);
    ctx.fillStyle=text;ctx.font="34px Georgia";ctx.fillText(`Glassline · ${label}`,gutter,43);
    ctx.fillStyle=subtle;ctx.font="15px system-ui";ctx.fillText("Resultater fra den lokale MI-GAN i Edge · identiske udsnit før og efter",gutter,71);
    const load=async png=>createImageBitmap(await(await fetch(`data:image/png;base64,${png}`)).blob());
    for (let i=0;i<rows.length;i++) {
      const row=rows[i], top=98+i*rowHeight, [x,y,w,h]=row.crop;
      ctx.strokeStyle="#4a514f";ctx.beginPath();ctx.moveTo(gutter,top);ctx.lineTo(width-gutter,top);ctx.stroke();
      ctx.fillStyle=text;ctx.font="23px Georgia";ctx.fillText(row.name,gutter,top+34);
      ctx.fillStyle=subtle;ctx.font="14px system-ui";
      ctx.fillText(`${w} × ${h} px udsnit · 3× · ${row.mode==="extend"?"original billedkant ved x=320":"overgang ved den malede maske"}`,gutter,top+58);
      const origin=await load(row.original);
      const xSource=gutter+11,ySource=top+122, sourceWidth=271, scale=sourceWidth/origin.width, sourceHeight=origin.height*scale;
      ctx.fillStyle=panel;ctx.fillRect(gutter,top+108,293,268);
      ctx.imageSmoothingEnabled=true;
      ctx.drawImage(origin,xSource,ySource,sourceWidth,sourceHeight);
      ctx.setLineDash([6,4]);ctx.strokeStyle=accent;ctx.lineWidth=2;
      const visibleW=Math.min(w,origin.width-x);
      ctx.strokeRect(xSource+x*scale,ySource+y*scale,visibleW*scale,h*scale);
      ctx.setLineDash([]);ctx.lineWidth=1;
      ctx.fillStyle=text;ctx.font="20px Georgia";ctx.fillText("Originalt motiv",gutter,top+418);
      ctx.fillStyle=subtle;ctx.font="13px system-ui";ctx.fillText("Stiplet felt markerer udsnittet",gutter,top+442);
      origin.close();
      for (const [profile,index] of [["previous",0],["natural",1]]) {
        const bitmap=await load(row[profile]);
        const left=351+index*390, viewTop=top+105;
        const dw=w*3, dh=h*3;
        ctx.fillStyle=panel;ctx.fillRect(left,viewTop,dw,dh);
        ctx.imageSmoothingEnabled=false;
        ctx.drawImage(bitmap,x,y,w,h,left,viewTop,dw,dh);
        ctx.imageSmoothingEnabled=true;
        if(row.mode==="extend") {
          const edge=left+(320-x)*3;
          ctx.fillStyle=accent;
          ctx.fillRect(edge-.5,viewTop-5,1,5);
          ctx.fillRect(edge-.5,viewTop+dh,1,5);
        }
        ctx.fillStyle=text;ctx.font="20px Georgia";ctx.fillText(index ? "Efter · 1.2" : "Før · 1.1-metode",left,top+465);
        const step=row.measurements[index].cropEdge.mean.toLocaleString("da-DK",{maximumFractionDigits:2});
        ctx.fillStyle=subtle;ctx.font="13px system-ui";ctx.fillText(`Gennemsnitligt RGB-spring ved kanten  ${step}`,left,top+487);
        bitmap.close();
      }
    }
    return Array.from(new Uint8Array(await(await sheet.convertToBlob()).arrayBuffer()));
  },{rows,label});
  return Buffer.from(png);
}

module.exports = {comparison,contactSheet};

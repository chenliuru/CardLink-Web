'use strict';
// Minimal standards-based XLSX: UTF-8 OOXML, stored ZIP entries, no formulas/macros or external links.
const CardLinkXlsx=(()=>{
 const enc=new TextEncoder();
 const xml=s=>String(s??'').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g,'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');
 const table=Uint32Array.from({length:256},(_,n)=>{for(let i=0;i<8;i++)n=(n>>>1)^((n&1)?0xedb88320:0);return n>>>0;});
 function crc(bytes){let n=0xffffffff;for(const b of bytes)n=(n>>>8)^table[(n^b)&255];return (n^0xffffffff)>>>0;}
 function zip(files){
  const chunks=[],central=[];let offset=0,size=0;
  const header=(len,fields)=>{const b=new Uint8Array(len),v=new DataView(b.buffer);for(const [at,n,width] of fields)width===2?v.setUint16(at,n,true):v.setUint32(at,n,true);return b;};
  for(const [name,content] of files){
   const n=enc.encode(name),d=enc.encode(content),c=crc(d);
   const local=header(30,[[0,0x04034b50,4],[4,20,2],[6,0x800,2],[12,33,2],[14,c,4],[18,d.length,4],[22,d.length,4],[26,n.length,2]]);
   const record=header(46,[[0,0x02014b50,4],[4,20,2],[6,20,2],[8,0x800,2],[14,33,2],[16,c,4],[20,d.length,4],[24,d.length,4],[28,n.length,2],[42,offset,4]]);
   chunks.push(local,n,d);central.push(record,n);offset+=local.length+n.length+d.length;size+=record.length+n.length;
   if(offset+size>50*1024*1024)throw Error('导出文件超过 50 MB，请缩小车次范围后重试。');
  }
  const end=header(22,[[0,0x06054b50,4],[8,files.length,2],[10,files.length,2],[12,size,4],[16,offset,4]]);
  const packed=new Uint8Array(offset+size+22);let at=0;for(const ch of [...chunks,...central,end]){packed.set(ch,at);at+=ch.length;}return packed;
 }
 const column=i=>{let s='';for(i++;i;i=Math.floor((i-1)/26))s=String.fromCharCode(65+(i-1)%26)+s;return s;};
 const base='http://schemas.openxmlformats.org/spreadsheetml/2006/main',rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships',pkg='http://schemas.openxmlformats.org/package/2006/relationships';
 const prolog='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
 function build(sheets){
  if(!sheets.length)throw Error('请选择导出内容');
  const files=[],add=(name,c)=>files.push([name,prolog+c]);
  const types=sheets.map((s,i)=>'<Override PartName="/xl/worksheets/sheet'+(i+1)+'.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('');
  add('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'+types+'</Types>');
  add('_rels/.rels','<Relationships xmlns="'+pkg+'"><Relationship Id="rId1" Type="'+rel+'/officeDocument" Target="xl/workbook.xml"/></Relationships>');
  add('xl/workbook.xml','<workbook xmlns="'+base+'" xmlns:r="'+rel+'"><sheets>'+sheets.map((s,i)=>'<sheet name="'+xml(s.name)+'" sheetId="'+(i+1)+'" r:id="rId'+(i+1)+'"/>').join('')+'</sheets></workbook>');
  add('xl/_rels/workbook.xml.rels','<Relationships xmlns="'+pkg+'">'+sheets.map((s,i)=>'<Relationship Id="rId'+(i+1)+'" Type="'+rel+'/worksheet" Target="worksheets/sheet'+(i+1)+'.xml"/>').join('')+'<Relationship Id="styles" Type="'+rel+'/styles" Target="styles.xml"/></Relationships>');
  add('xl/styles.xml','<styleSheet xmlns="'+base+'"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="2" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>');
  sheets.forEach((s,i)=>{
   const rows=[s.headers,...s.rows],n=s.headers.length;
   if(rows.length>1048576||n>16384)throw Error('工作表超出 Excel 容量，请缩小范围。');
   const widths=s.headers.map((h,j)=>Math.min(42,Math.max(12,String(h).length*2+3,...rows.slice(1,301).map(r=>Math.min(42,String(r[j]??'').length+2)))));
   const body=rows.map((row,y)=>'<row r="'+(y+1)+'">'+row.map((v,x)=>{
    const addr=column(x)+(y+1),sty=y===0?1:s.money?.includes(x)?2:typeof v==='string'&&v.length>28?3:0;
    if(typeof v==='number'&&Number.isFinite(v))return '<c r="'+addr+'" s="'+sty+'"><v>'+v+'</v></c>';
    if(String(v??'').length>32767)throw Error('存在超过 Excel 单元格长度限制的内容，请缩小范围或联系管理员。');
    // Inline strings prevent Excel interpreting user-entered =,+,-,@ or digits as formulas/numbers.
    return '<c r="'+addr+'" s="'+sty+'" t="inlineStr"><is><t xml:space="preserve">'+xml(v)+'</t></is></c>';
   }).join('')+'</row>').join('');
   add('xl/worksheets/sheet'+(i+1)+'.xml','<worksheet xmlns="'+base+'"><dimension ref="A1:'+column(n-1)+rows.length+'"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>'+widths.map((w,x)=>'<col min="'+(x+1)+'" max="'+(x+1)+'" width="'+w+'" customWidth="1"/>').join('')+'</cols><sheetData>'+body+'</sheetData><autoFilter ref="A1:'+column(n-1)+rows.length+'"/></worksheet>');
  });return zip(files);
 }
 return {build};
})();
if(typeof module==='object')module.exports=CardLinkXlsx;

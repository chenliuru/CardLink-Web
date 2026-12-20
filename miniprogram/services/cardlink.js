import config from '../config/index';

let legacyDb;
function getLegacyDb(){
  if(!legacyDb) legacyDb=require('../libs/cloudbase').db;
  return legacyDb;
}

export async function rpc(action, params={}){
  const res=await getLegacyDb().rpc('cl_beta',{p_action:action,p:params});
  if(res.error) throw new Error(res.error.message || '云端操作失败');
  return res.data;
}

function commandId(){
  return `mp-${Date.now()}-${Math.random().toString(36).slice(2,10)}`;
}

export async function api(action, params={}, options={}){
  if(config.useNativeCloudFunction){
    if(!wx.cloud||typeof wx.cloud.callFunction!=='function') throw new Error('微信云函数尚未初始化');
    const res=await wx.cloud.callFunction({name:config.functionName,data:{action,p:params}});
    const result=res?.result;
    if(!result?.ok) throw new Error(result?.message||result?.code||'云端操作失败');
    return result.data;
  }
  const legacy={
    'cars.listMine':'list',
    'cars.get':'detail',
    'auth.me':'me',
    'auth.profile':'profile',
    'bills.list':'bills',
    'payments.list':'receipts',
    'payments.get':'receipt'
  };
  if(action==='payments.get') return rpc('receipt',{id:params.receiptId});
  if(legacy[action]) return rpc(legacy[action],params);
  if(options.allowLegacyClaim===true) return rpc(action,params);
  throw new Error('V1.6 云函数尚未配置，当前仅可查看旧版车次数据');
}

export const cardlinkApi={
  bootstrap:()=>api('auth.bootstrap'),
  listCars:()=>api('cars.listMine'),
  getCar:carId=>api('cars.get',{carId}),
  publishCar:payload=>api('cars.publish',{...payload,commandId:payload.commandId||commandId()}),
  claimPreview:payload=>api('claims.preview',{...payload,commandId:payload.commandId||commandId()}),
  claimConfirm:payload=>api('claims.confirm',{...payload,commandId:payload.commandId||commandId()}),
  cancelOrder:payload=>api('orders.cancel',{...payload,commandId:payload.commandId||commandId()}),
  lockSets:payload=>api('sets.lock',{...payload,commandId:payload.commandId||commandId()}),
  cutoff:payload=>api('sets.cutoff',{...payload,commandId:payload.commandId||commandId()}),
  listBills:()=>api('bills.list'),
  createExtraBill:payload=>api('bills.createExtra',{...payload,commandId:payload.commandId||commandId()}),
  listPayments:()=>api('payments.list'),
  getPayment:receiptId=>api('payments.get',{receiptId}),
  submitPayment:payload=>api('payments.submit',{...payload,commandId:payload.commandId||commandId()}),
  reviewPayment:payload=>api('payments.review',{...payload,commandId:payload.commandId||commandId()}),
  beginFile:payload=>api('files.begin',{...payload,commandId:payload.commandId||commandId()}),
  finalizeFile:payload=>api('files.finalize',{...payload,commandId:payload.commandId||commandId()}),
  resolveFile:fileId=>api('files.resolve',{fileId}),
  async uploadProof(localPath,{purpose='PAYMENT_PROOF',mimeType='image/jpeg',sizeBytes=0}={}){
    if(!config.useNativeCloudFunction||!wx.cloud||typeof wx.cloud.uploadFile!=='function') throw new Error('文件存储云函数尚未配置');
    const begin=await this.beginFile({purpose,mimeType,sizeBytes});
    if(!begin?.cloudPath||!begin?.uploadToken) throw new Error('文件上传初始化失败');
    const uploaded=await wx.cloud.uploadFile({cloudPath:begin.cloudPath,filePath:localPath});
    if(!uploaded?.fileID) throw new Error('文件上传失败');
    const finalized=await this.finalizeFile({uploadToken:begin.uploadToken,fileId:uploaded.fileID});
    return finalized?.fileId||uploaded.fileID;
  }
};

import {createClient} from '@libsql/client/web';
import {configureDatabase} from '../../server/database-config.mjs';
import {powerEndpoint} from '../../server/endpoints/power.mjs';
configureDatabase(createClient);
export const onRequest=context=>powerEndpoint(context.request,{env:context.env});

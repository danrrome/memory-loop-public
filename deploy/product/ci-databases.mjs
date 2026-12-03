import pg from 'pg';
if(process.env.CI!=='true')throw Error('CI_ONLY');
const pool=new pg.Pool({connectionString:'postgresql://postgres:ci-only-password@127.0.0.1:55432/postgres'});
try{
 for(const name of ['memory_loop_product_test','memory_loop_import_test','memory_loop_isolation_test'])await pool.query(`CREATE DATABASE ${name}`);
 for(const name of ['memory_loop_api_test','memory_loop_worker_test'])await pool.query(`CREATE ROLE ${name} LOGIN PASSWORD 'ci-only-password' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`);
}finally{await pool.end();}

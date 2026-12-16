SELECT COUNT(*) AS b31_missing_priv FROM information_schema.tables t
  JOIN (SELECT 'ops_user' AS table_name, 'SELECT' AS privilege_type
        UNION ALL SELECT 'ops_user','INSERT' UNION ALL SELECT 'ops_user','UPDATE'
        UNION ALL SELECT 'ops_role','SELECT' UNION ALL SELECT 'ops_role_permission','SELECT'
        UNION ALL SELECT 'shop_inspection','SELECT' UNION ALL SELECT 'shop_inspection','INSERT'
        UNION ALL SELECT 'shop_inspection_item','SELECT' UNION ALL SELECT 'shop_inspection_item','INSERT'
        UNION ALL SELECT 'promo_banner','SELECT' UNION ALL SELECT 'promo_banner','INSERT'
        UNION ALL SELECT 'promo_banner','UPDATE' UNION ALL SELECT 'dict_item','SELECT') p
 WHERE t.table_schema='storyhouse_clean' AND t.table_name=p.table_name
   AND NOT EXISTS (SELECT 1 FROM information_schema.table_privileges tp
     WHERE tp.table_schema=t.table_schema AND tp.table_name=t.table_name
       AND tp.grantee=CONCAT(QUOTE('sh_app'),'@',QUOTE('127.0.0.1')) AND tp.privilege_type=p.privilege_type);
SELECT COUNT(*) AS b31_unexpected_delete FROM information_schema.table_privileges p
 WHERE p.table_schema='storyhouse_clean'
   AND p.table_name IN ('ops_user','ops_role','ops_role_permission','shop_inspection','shop_inspection_item','promo_banner','dict_item')
   AND p.grantee=CONCAT(QUOTE('sh_app'),'@',QUOTE('127.0.0.1')) AND p.privilege_type='DELETE';
SELECT COUNT(*) AS sh_app_ddl_privs FROM information_schema.schema_privileges
 WHERE grantee=CONCAT(QUOTE('sh_app'),'@',QUOTE('127.0.0.1'))
   AND privilege_type IN ('CREATE','ALTER','DROP','CREATE VIEW','CREATE ROUTINE','ALTER ROUTINE','DROP ROUTINE','TRIGGER','REFERENCES','INDEX');
SELECT GROUP_CONCAT(DISTINCT privilege_type ORDER BY privilege_type) AS sh_app_global_privs FROM information_schema.schema_privileges
 WHERE grantee=CONCAT(QUOTE('sh_app'),'@',QUOTE('127.0.0.1')) AND table_schema='storyhouse_clean';
SELECT COUNT(*) AS sh_app_dangerous_table_privs FROM information_schema.table_privileges
 WHERE table_schema='storyhouse_clean' AND grantee=CONCAT(QUOTE('sh_app'),'@',QUOTE('127.0.0.1'))
   AND privilege_type IN ('DROP','ALTER','CREATE','TRIGGER','REFERENCES','INDEX');

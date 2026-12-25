-- حذف عالم العرض يمشي على الجداول بترتيب القاعدة، وهو ما يثبت. كل رابط بين جداول العالم لازم
-- يتأجل لآخر العملية، وهالاثنين كانوا الوحيدين اللي ما يتأجلون.
alter table banks alter constraint banks_ledger_account_id_fkey deferrable;
alter table contest_funds alter constraint contest_funds_ledger_account_id_fkey deferrable;

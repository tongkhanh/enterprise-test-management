-- This file runs only in the disposable ETMS database after loading sample-data.sql.
-- Match the sample SQL's documented password for the seeded test accounts.
UPDATE users SET password = '$2y$10$HezqxiaNj19CVxre6zZ.luZx2s5w08kLIx4havlvEUv4qH74C5B06';

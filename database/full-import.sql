CREATE TABLE IF NOT EXISTS bookings (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  location ENUM('Padi','Korattur') NOT NULL,
  booking_date VARCHAR(10) NOT NULL,
  start_time VARCHAR(5) NOT NULL,
  end_time VARCHAR(5) NOT NULL,
  bill_no VARCHAR(100) NOT NULL DEFAULT '',
  function_name VARCHAR(255) NOT NULL,
  customer_name VARCHAR(255) NOT NULL,
  mobile VARCHAR(64) NOT NULL,
  amount INT NOT NULL DEFAULT 0,
  advance_received INT NOT NULL DEFAULT 0,
  status ENUM('confirmed','cancelled') NOT NULL DEFAULT 'confirmed',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX bookings_location_date_idx (location, booking_date),
  UNIQUE INDEX bookings_exact_slot_idx (location, booking_date, start_time, end_time)
);

CREATE TABLE IF NOT EXISTS expenses (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  expense_date VARCHAR(10) NOT NULL,
  location ENUM('Padi','Korattur','General') NOT NULL,
  category VARCHAR(255) NOT NULL,
  description VARCHAR(1000) NOT NULL,
  amount INT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  order_id VARCHAR(100) NOT NULL DEFAULT '',
  INDEX expenses_date_location_idx (expense_date, location)
);

CREATE TABLE IF NOT EXISTS additional_income (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  income_date VARCHAR(10) NOT NULL,
  location ENUM('Padi','Korattur','General') NOT NULL,
  category VARCHAR(255) NOT NULL,
  description VARCHAR(1000) NOT NULL,
  amount INT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX income_date_location_idx (income_date, location)
);

CREATE TABLE IF NOT EXISTS staff_users (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(30) NOT NULL,
  password_hash VARCHAR(64) NOT NULL,
  password_salt VARCHAR(32) NOT NULL,
  role ENUM('admin','viewer') NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE INDEX staff_users_username_idx (username)
);

CREATE TABLE order_additions_v5 (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  order_id VARCHAR(100) NOT NULL,
  customer_name VARCHAR(255) NOT NULL DEFAULT '',
  mobile_no VARCHAR(64) NOT NULL DEFAULT '',
  function_name VARCHAR(255) NOT NULL DEFAULT '',
  customer_address VARCHAR(1000) NOT NULL DEFAULT '',
  venue VARCHAR(500) NOT NULL DEFAULT '',
  bill_date VARCHAR(10) NOT NULL DEFAULT '',
  function_date VARCHAR(10) NOT NULL,
  function_time VARCHAR(5) NOT NULL,
  meal_session ENUM('Breakfast','Lunch','Dinner') NOT NULL,
  food_type ENUM('Veg','Non-Veg') NOT NULL,
  item_name VARCHAR(1000) NOT NULL,
  original_qty INT NOT NULL DEFAULT 0,
  unit VARCHAR(64) NOT NULL,
  rate INT NOT NULL,
  discount INT NOT NULL DEFAULT 0,
  discount_qty INT NOT NULL DEFAULT 0,
  discount_rate INT NOT NULL DEFAULT 0,
  advance_entries JSON NOT NULL,
  advance_total INT NOT NULL DEFAULT 0,
  remarks VARCHAR(2000) NOT NULL DEFAULT '',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX order_additions_v5_order_date_idx (order_id, function_date)
);

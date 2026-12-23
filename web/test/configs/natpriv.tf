# Test config (web/test/natpriv.scene.json): examples/guarded-db with the NAT
# gateway moved into the db subnet, which has no route out.
terraform {
  required_providers { aws = { source = "hashicorp/aws", version = "~> 5.0" } }
}
provider "aws" {
  region                      = "eu-west-2"
  access_key                  = "mock"
  secret_key                  = "mock"
  skip_credentials_validation = true
  skip_requesting_account_id  = true
  skip_metadata_api_check     = true
  skip_region_validation      = true
}

# ---------------------------------------------------------------------------
# examples/guarded-db -- this is `three-tier`, plus a NAT gateway for the app
# tier, plus a NACL with rules on the db subnet.
#
# The app subnet sends 0.0.0.0/0 to the NAT gateway, which sits in the public
# subnet, so app can reach the internet (outbound only). The db subnet's NACL
# has a deny rule 105 for 10.0.0.0/16 on port 5432, after the allow for app's
# 10.0.2.0/24. Rule 105 is why web can't reach db, even before db_sg turns it
# away.
# ---------------------------------------------------------------------------

resource "aws_vpc" "main" {
  cidr_block = "10.0.0.0/16"
  tags = { Name = "three-tier-vpc" }
}

resource "aws_internet_gateway" "igw" {
  vpc_id = aws_vpc.main.id
}

# ---------- web tier: public subnet ----------
resource "aws_subnet" "public" {
  vpc_id            = aws_vpc.main.id
  cidr_block        = "10.0.1.0/24"
  availability_zone = "eu-west-2a"
  tags = { Name = "three-tier-public-subnet" }

  # Servers here get a public address; AWS needs one to reach the internet
  map_public_ip_on_launch = true
}
resource "aws_route_table" "public" {
  vpc_id = aws_vpc.main.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.igw.id
  }
}
resource "aws_route_table_association" "public" {
  subnet_id      = aws_subnet.public.id
  route_table_id = aws_route_table.public.id
}

# ---------- app + db tiers: private subnets, no internet route ----------
# Deliberately irrelevant to between(): server-to-server traffic within one
# VPC uses the implicit local route, not these route tables.
resource "aws_subnet" "app" {
  vpc_id            = aws_vpc.main.id
  cidr_block        = "10.0.2.0/24"
  availability_zone = "eu-west-2b"
  tags = { Name = "three-tier-app-subnet" }
}
resource "aws_subnet" "db" {
  vpc_id            = aws_vpc.main.id
  cidr_block        = "10.0.3.0/24"
  availability_zone = "eu-west-2c"
  tags = { Name = "three-tier-db-subnet" }
}
resource "aws_route_table" "private" {
  vpc_id = aws_vpc.main.id
  # deliberately empty -- only the implicit local route exists
}
resource "aws_route_table" "app_nat" {
  vpc_id = aws_vpc.main.id
  route {
    cidr_block     = "0.0.0.0/0"
    nat_gateway_id = aws_nat_gateway.nat.id
  }
}
resource "aws_route_table_association" "app" {
  subnet_id      = aws_subnet.app.id
  route_table_id = aws_route_table.app_nat.id
}
resource "aws_route_table_association" "db" {
  subnet_id      = aws_subnet.db.id
  route_table_id = aws_route_table.private.id
}

# ---------- security groups ----------
# web_sg: wide open egress, no ingress rule needed for the pairs this
# example tests.
resource "aws_security_group" "web_sg" {
  name   = "three-tier-web-sg"
  vpc_id = aws_vpc.main.id
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

# app_sg: ingress 8080 from web_sg by security-group reference (not a
# cidr_blocks range) -- the SG-to-SG case between() has to handle. Open
# egress so app can reach db on 5432.
resource "aws_security_group" "app_sg" {
  name   = "three-tier-app-sg"
  vpc_id = aws_vpc.main.id
  ingress {
    from_port       = 8080
    to_port         = 8080
    protocol        = "tcp"
    security_groups = [aws_security_group.web_sg.id]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

# db_sg: ingress 5432 from app_sg ONLY -- web must not be able to reach db
# directly. No egress rule: db never needs to initiate outbound here.
resource "aws_security_group" "db_sg" {
  name   = "three-tier-db-sg"
  vpc_id = aws_vpc.main.id
  ingress {
    from_port       = 5432
    to_port         = 5432
    protocol        = "tcp"
    security_groups = [aws_security_group.app_sg.id]
  }
}

# ---------- instances ----------
resource "aws_instance" "web" {
  ami                    = "ami-0abcdef1234567890"
  instance_type          = "t3.micro"
  subnet_id              = aws_subnet.public.id
  vpc_security_group_ids = [aws_security_group.web_sg.id]
  tags = { Name = "web" }
}
resource "aws_instance" "app" {
  ami                    = "ami-0abcdef1234567890"
  instance_type          = "t3.micro"
  subnet_id              = aws_subnet.app.id
  vpc_security_group_ids = [aws_security_group.app_sg.id]
  tags = { Name = "app" }
}
resource "aws_instance" "db" {
  ami                    = "ami-0abcdef1234567890"
  instance_type          = "t3.micro"
  subnet_id              = aws_subnet.db.id
  vpc_security_group_ids = [aws_security_group.db_sg.id]
  tags = { Name = "db" }
}

# ---------- MOCKUP VARIANT: a NAT gateway for the app tier, and a NACL with rules on the db subnet ----------
resource "aws_eip" "nat" {
  domain = "vpc"
}

resource "aws_nat_gateway" "nat" {
  allocation_id = aws_eip.nat.id
  subnet_id     = aws_subnet.db.id
}

resource "aws_network_acl" "db" {
  vpc_id     = aws_vpc.main.id
  subnet_ids = [aws_subnet.db.id]
  ingress {
    rule_no    = 100
    protocol   = "tcp"
    action     = "allow"
    cidr_block = "10.0.2.0/24"
    from_port  = 5432
    to_port    = 5432
  }
  ingress {
    rule_no    = 105
    protocol   = "tcp"
    action     = "deny"
    cidr_block = "10.0.0.0/16"
    from_port  = 5432
    to_port    = 5432
  }
  ingress {
    rule_no    = 110
    protocol   = "tcp"
    action     = "allow"
    cidr_block = "10.0.0.0/16"
    from_port  = 1024
    to_port    = 65535
  }
  egress {
    rule_no    = 100
    protocol   = "tcp"
    action     = "allow"
    cidr_block = "10.0.0.0/16"
    from_port  = 1024
    to_port    = 65535
  }
}

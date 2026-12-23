# Test config (web/test/twovpc.scene.json): examples/three-tier plus a second
# server in the public subnet and a second VPC with one public subnet.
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
# examples/three-tier -- week 2 target for between() (server-to-server
# reachability). Plain aws_instance for every tier, including "db" -- RDS
# attribute shapes are deliberately out of scope for this example.
#
# No aws_network_acl resources at all: every subnet here relies on the
# default (always-allow) NACL, so this example tests security-group
# reasoning in isolation. NACL behaviour has its own dedicated example in
# examples/nacl-trap -- keeping each example to one thing means a failing
# test here can only mean one thing.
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
resource "aws_route_table_association" "app" {
  subnet_id      = aws_subnet.app.id
  route_table_id = aws_route_table.private.id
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

resource "aws_instance" "web2" {
  ami                    = "ami-0abcdef1234567890"
  instance_type          = "t3.micro"
  subnet_id              = aws_subnet.public.id
  vpc_security_group_ids = [aws_security_group.web_sg.id]
  tags = { Name = "web2" }
}
resource "aws_vpc" "other" {
  cidr_block = "10.1.0.0/16"
  tags = { Name = "other-vpc" }
}
resource "aws_internet_gateway" "other" {
  vpc_id = aws_vpc.other.id
}
resource "aws_subnet" "edge" {
  vpc_id     = aws_vpc.other.id
  cidr_block = "10.1.1.0/24"
  tags = { Name = "other-edge-subnet" }

  # Servers here get a public address; AWS needs one to reach the internet
  map_public_ip_on_launch = true
}
resource "aws_route_table" "edge" {
  vpc_id = aws_vpc.other.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.other.id
  }
}
resource "aws_route_table_association" "edge" {
  subnet_id      = aws_subnet.edge.id
  route_table_id = aws_route_table.edge.id
}
resource "aws_security_group" "edge_sg" {
  name   = "edge-sg"
  vpc_id = aws_vpc.other.id
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}
resource "aws_instance" "edge" {
  ami                    = "ami-0abcdef1234567890"
  instance_type          = "t3.micro"
  subnet_id              = aws_subnet.edge.id
  vpc_security_group_ids = [aws_security_group.edge_sg.id]
  tags = { Name = "edge" }
}

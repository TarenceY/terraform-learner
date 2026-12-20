# ai-three-tier

Prompt: "Write a beginner-friendly Terraform config for a 3-tier architecture on AWS (web, app, database subnets with security groups)."

Source: fresh AI answer, no project context, saved unedited.
Date: 2026-12-20

Files: main.tf

---

Below is a beginner-friendly Terraform config for a 3-tier AWS architecture. I wrote it from memory and have not run `terraform validate` or `plan` on it.

## Layout
One `main.tf` is enough to start. You can split it into files later.

```hcl
############################################
# main.tf - 3-tier architecture on AWS
############################################

terraform {
  required_version = ">= 1.5"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }
}

provider "aws" {
  region = var.region
}

############################################
# Variables
############################################
variable "region" {
  type    = string
  default = "us-east-1"
}

variable "project" {
  type    = string
  default = "three-tier-demo"
}

variable "vpc_cidr" {
  type    = string
  default = "10.0.0.0/16"
}

# One CIDR per tier, one per AZ (2 AZs for high availability)
variable "web_subnet_cidrs" {
  type    = list(string)
  default = ["10.0.1.0/24", "10.0.2.0/24"]
}

variable "app_subnet_cidrs" {
  type    = list(string)
  default = ["10.0.11.0/24", "10.0.12.0/24"]
}

variable "db_subnet_cidrs" {
  type    = list(string)
  default = ["10.0.21.0/24", "10.0.22.0/24"]
}

data "aws_availability_zones" "available" {
  state = "available"
}

locals {
  azs = slice(data.aws_availability_zones.available.names, 0, 2)
}

############################################
# Networking: VPC, subnets, gateways, routes
############################################
resource "aws_vpc" "main" {
  cidr_block           = var.vpc_cidr
  enable_dns_support   = true
  enable_dns_hostnames = true
  tags                 = { Name = "${var.project}-vpc" }
}

resource "aws_internet_gateway" "igw" {
  vpc_id = aws_vpc.main.id
  tags   = { Name = "${var.project}-igw" }
}

# Web tier: public subnets
resource "aws_subnet" "web" {
  count                   = length(var.web_subnet_cidrs)
  vpc_id                  = aws_vpc.main.id
  cidr_block              = var.web_subnet_cidrs[count.index]
  availability_zone       = local.azs[count.index]
  map_public_ip_on_launch = true
  tags                    = { Name = "${var.project}-web-${count.index + 1}" }
}

# App tier: private subnets
resource "aws_subnet" "app" {
  count             = length(var.app_subnet_cidrs)
  vpc_id            = aws_vpc.main.id
  cidr_block        = var.app_subnet_cidrs[count.index]
  availability_zone = local.azs[count.index]
  tags              = { Name = "${var.project}-app-${count.index + 1}" }
}

# Database tier: private subnets
resource "aws_subnet" "db" {
  count             = length(var.db_subnet_cidrs)
  vpc_id            = aws_vpc.main.id
  cidr_block        = var.db_subnet_cidrs[count.index]
  availability_zone = local.azs[count.index]
  tags              = { Name = "${var.project}-db-${count.index + 1}" }
}

# NAT gateway so the app tier can reach the internet (updates, APIs).
# Note: NAT gateways cost money while they exist (about $32/month plus data).
resource "aws_eip" "nat" {
  domain = "vpc"
}

resource "aws_nat_gateway" "nat" {
  allocation_id = aws_eip.nat.id
  subnet_id     = aws_subnet.web[0].id # must live in a public subnet
  tags          = { Name = "${var.project}-nat" }
  depends_on    = [aws_internet_gateway.igw]
}

# Public route table (web tier -> internet gateway)
resource "aws_route_table" "public" {
  vpc_id = aws_vpc.main.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.igw.id
  }
  tags = { Name = "${var.project}-public-rt" }
}

resource "aws_route_table_association" "web" {
  count          = length(aws_subnet.web)
  subnet_id      = aws_subnet.web[count.index].id
  route_table_id = aws_route_table.public.id
}

# Private route table for the app tier (-> NAT)
resource "aws_route_table" "app" {
  vpc_id = aws_vpc.main.id
  route {
    cidr_block     = "0.0.0.0/0"
    nat_gateway_id = aws_nat_gateway.nat.id
  }
  tags = { Name = "${var.project}-app-rt" }
}

resource "aws_route_table_association" "app" {
  count          = length(aws_subnet.app)
  subnet_id      = aws_subnet.app[count.index].id
  route_table_id = aws_route_table.app.id
}

# DB route table: no internet route at all
resource "aws_route_table" "db" {
  vpc_id = aws_vpc.main.id
  tags   = { Name = "${var.project}-db-rt" }
}

resource "aws_route_table_association" "db" {
  count          = length(aws_subnet.db)
  subnet_id      = aws_subnet.db[count.index].id
  route_table_id = aws_route_table.db.id
}

############################################
# Security groups (each tier only trusts the tier above it)
############################################
resource "aws_security_group" "web" {
  name        = "${var.project}-web-sg"
  description = "Allow HTTP/HTTPS from the internet"
  vpc_id      = aws_vpc.main.id

  ingress {
    description = "HTTP"
    from_port   = 80
    to_port     = 80
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  ingress {
    description = "HTTPS"
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = { Name = "${var.project}-web-sg" }
}

resource "aws_security_group" "app" {
  name        = "${var.project}-app-sg"
  description = "Allow app traffic from the web tier only"
  vpc_id      = aws_vpc.main.id

  ingress {
    description     = "App port from web tier"
    from_port       = 8080
    to_port         = 8080
    protocol        = "tcp"
    security_groups = [aws_security_group.web.id]
  }

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = { Name = "${var.project}-app-sg" }
}

resource "aws_security_group" "db" {
  name        = "${var.project}-db-sg"
  description = "Allow MySQL from the app tier only"
  vpc_id      = aws_vpc.main.id

  ingress {
    description     = "MySQL from app tier"
    from_port       = 3306
    to_port         = 3306
    protocol        = "tcp"
    security_groups = [aws_security_group.app.id]
  }

  # No egress rules: the DB doesn't need to initiate outbound connections.

  tags = { Name = "${var.project}-db-sg" }
}

############################################
# Database (RDS MySQL) - optional but completes the tier
############################################
variable "db_username" {
  type    = string
  default = "admin"
}

resource "aws_db_subnet_group" "main" {
  name       = "${var.project}-db-subnets"
  subnet_ids = aws_subnet.db[*].id
}

resource "aws_db_instance" "main" {
  identifier             = "${var.project}-db"
  engine                 = "mysql"
  engine_version         = "8.0"
  instance_class         = "db.t3.micro"
  allocated_storage      = 20
  db_name                = "appdb"
  username               = var.db_username
  manage_master_user_password = true # AWS stores the password in Secrets Manager
  db_subnet_group_name   = aws_db_subnet_group.main.name
  vpc_security_group_ids = [aws_security_group.db.id]
  publicly_accessible    = false
  skip_final_snapshot    = true # fine for learning, NOT for production
}

############################################
# Outputs
############################################
output "vpc_id" {
  value = aws_vpc.main.id
}

output "web_subnet_ids" {
  value = aws_subnet.web[*].id
}

output "app_subnet_ids" {
  value = aws_subnet.app[*].id
}

output "db_subnet_ids" {
  value = aws_subnet.db[*].id
}

output "db_endpoint" {
  value = aws_db_instance.main.endpoint
}
```

## How to run it
```bash
terraform init      # downloads the AWS provider
terraform plan      # preview what will be created
terraform apply     # create it (type "yes")
terraform destroy   # tear it down when finished, to stop charges
```
You need AWS credentials configured first, for example with `aws configure` or the `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` environment variables.

## Key ideas for beginners
- **Tiers and subnets:** web subnets are public and route to the internet gateway. App subnets are private and reach out through the NAT gateway. DB subnets are private with no internet route.
- **Security groups chain together:** the app group only accepts traffic from the web group, and the DB group only accepts traffic from the app group. Referencing `security_groups = [...]` instead of IP ranges is what enforces this.
- **`count` and `[*]`:** `count` creates one subnet per CIDR in the list, and `aws_subnet.web[*].id` collects all their IDs.
- **Two AZs:** spreading subnets across two availability zones lets the setup survive an AZ failure.
- **Password handling:** `manage_master_user_password = true` keeps the DB password out of your Terraform code and state file.

## Cost and next steps
- The NAT gateway and RDS instance cost money while they exist, so run `terraform destroy` when you finish.
- The config creates no EC2 instances, load balancer or auto scaling groups. A natural next step is an ALB in the web subnets and an auto scaling group of EC2 instances in the app subnets, using `aws_security_group.web` and `aws_security_group.app`.
- For production, add a NAT per AZ, a remote state backend (S3 plus DynamoDB locking), Multi-AZ RDS, and tighter egress rules.

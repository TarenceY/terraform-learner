# ai-vpc-web

Prompt: "Write Terraform for AWS: a VPC with a public subnet and a web server I can reach over HTTP."

Source: fresh AI answer, no project context, saved unedited.
Date: 2026-12-20

Files: main.tf

---

Here is a Terraform config for a VPC, one public subnet, an internet gateway, a route table, a security group that allows HTTP, and an EC2 web server running nginx. I haven't run `terraform validate` or `apply` on it.

```hcl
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

variable "region" {
  type    = string
  default = "us-east-1"
}

variable "instance_type" {
  type    = string
  default = "t3.micro"
}

# Latest Amazon Linux 2023 AMI
data "aws_ssm_parameter" "al2023" {
  name = "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64"
}

data "aws_availability_zones" "available" {
  state = "available"
}

resource "aws_vpc" "main" {
  cidr_block           = "10.0.0.0/16"
  enable_dns_support   = true
  enable_dns_hostnames = true
  tags                 = { Name = "web-vpc" }
}

resource "aws_internet_gateway" "igw" {
  vpc_id = aws_vpc.main.id
  tags   = { Name = "web-igw" }
}

resource "aws_subnet" "public" {
  vpc_id                  = aws_vpc.main.id
  cidr_block              = "10.0.1.0/24"
  availability_zone       = data.aws_availability_zones.available.names[0]
  map_public_ip_on_launch = true
  tags                    = { Name = "web-public-subnet" }
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.main.id

  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.igw.id
  }

  tags = { Name = "web-public-rt" }
}

resource "aws_route_table_association" "public" {
  subnet_id      = aws_subnet.public.id
  route_table_id = aws_route_table.public.id
}

resource "aws_security_group" "web" {
  name        = "web-sg"
  description = "Allow HTTP in, all out"
  vpc_id      = aws_vpc.main.id

  ingress {
    description = "HTTP"
    from_port   = 80
    to_port     = 80
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = { Name = "web-sg" }
}

resource "aws_instance" "web" {
  ami                    = data.aws_ssm_parameter.al2023.value
  instance_type          = var.instance_type
  subnet_id              = aws_subnet.public.id
  vpc_security_group_ids = [aws_security_group.web.id]

  user_data = <<-EOF
    #!/bin/bash
    dnf install -y nginx
    echo "<h1>Hello from Terraform</h1>" > /usr/share/nginx/html/index.html
    systemctl enable --now nginx
  EOF

  user_data_replace_on_change = true

  metadata_options {
    http_tokens = "required" # IMDSv2 only
  }

  tags = { Name = "web-server" }
}

output "web_url" {
  value = "http://${aws_instance.web.public_ip}"
}
```

To use it, save the config as `main.tf`, then run `terraform init`, `terraform apply`, and open the `web_url` output. Give the instance a minute or so to finish installing nginx before you load the page. Run `terraform destroy` when you're done so you aren't billed for it.

Notes:
- Port 80 is open to the whole internet (`0.0.0.0/0`). Narrow `cidr_blocks` if you only want specific IPs to reach it.
- The config has no SSH ingress rule and no key pair, so you can't log in to the instance. If you need shell access, either add AWS Systems Manager Session Manager (an instance profile with `AmazonSSMManagedInstanceCore`) or add port 22 plus a `key_name`.
- The AMI is looked up through the public SSM parameter, so it always picks the latest Amazon Linux 2023 image. For x86_64 that matches `t3.micro`. If you switch to a Graviton instance type, change the parameter name to the arm64 one.
- The server uses HTTP only. For HTTPS you'd add an ALB with an ACM certificate or terminate TLS on the instance.
